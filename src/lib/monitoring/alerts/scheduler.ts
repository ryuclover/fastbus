import { randomUUID } from "node:crypto";
import { db, transaction } from "../../server/db/database";
import { unseal } from "../../server/auth/crypto";
import type { MonitorConfig, MonitorRow } from "./schema";
import {
  monitorSpacing,
  providerSpacing,
  providerBackoff,
} from "../providers/pacing";
import {
  supportsMonitoring,
  capabilityMessage,
} from "../providers/capabilities";
import { diagnosticCode } from "../runtime/diagnostics";
import { targetFor } from "./matching";
import { recordResult } from "./recording";
import type { Query } from "./types";

/** Escolhe o monitor vencido, reserva a fonte, consulta e registra o resultado. */
export async function runOneQuery(query: Query) {
  const rows = (await db()
    .prepare(
      "SELECT * FROM monitors WHERE active=1 AND next_at<=? ORDER BY next_at LIMIT 100",
    )
    .all(Date.now())) as MonitorRow[];
  for (const monitor of rows) {
    const config = unseal<MonitorConfig>(monitor.config, monitor.id);
    if (!targetFor(config, monitor.cursor)) {
      await db()
        .prepare("UPDATE monitors SET active=0,status=? WHERE id=?")
        .run(
          config.providers.some((p) => supportsMonitoring(p, config.benefit))
            ? "Período encerrado"
            : capabilityMessage,
          monitor.id,
        );
      continue;
    }
    const reservation = await transaction(async () => {
      const now = Date.now();
      let earliest = Infinity;
      const count = config.providers.filter((p) =>
        supportsMonitoring(p, config.benefit),
      ).length;
      for (let offset = 0; offset < count; offset++) {
        const cursor = monitor.cursor + offset;
        const candidate = targetFor(config, cursor);
        if (!candidate) break;
        const gate = (await db()
          .prepare(
            "INSERT INTO providers(id,next_at) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET next_at=excluded.next_at WHERE providers.next_at<=? RETURNING failures",
          )
          .get(candidate.provider, now + providerSpacing(), now)) as
          { failures: number } | undefined;
        if (gate) {
          const next =
            process.env.FASTBUS_CLOUD_MODE === "daily"
              ? Date.parse(new Date(now + 86400000).toISOString().slice(0, 10))
              : now + monitorSpacing(config.intervalMinutes);
          await db()
            .prepare("UPDATE monitors SET next_at=? WHERE id=?")
            .run(next, monitor.id);
          return { target: candidate, cursor, failures: gate.failures };
        }
        const paused = (await db()
          .prepare("SELECT next_at FROM providers WHERE id=?")
          .get(candidate.provider)) as { next_at: number };
        earliest = Math.min(earliest, paused.next_at);
      }
      if (Number.isFinite(earliest))
        await db()
          .prepare(
            "UPDATE monitors SET next_at=?,status='Aguardando intervalo da fonte' WHERE id=?",
          )
          .run(earliest, monitor.id);
      return null;
    });
    if (!reservation) continue;
    const { target } = reservation;
    let status: string;
    let code = "QUERY_FAILED";
    const runId = randomUUID();
    await db()
      .prepare(
        "INSERT INTO query_runs(id,monitor_id,provider,travel_date,started_at,code) VALUES (?,?,?,?,?,'RUNNING')",
      )
      .run(runId, monitor.id, target.provider, target.date, Date.now());
    let failures = 0;
    let nextProviderAt = Date.now() + providerSpacing();
    try {
      const response = await query(config, target.provider, target.date);
      const unconfirmed = response.result.error === "ID_JOVEM_UNCONFIRMED";
      const error =
        (!!response.result.error && !unconfirmed) || !!response.blockedUntil;
      if (error) {
        failures = reservation.failures + 1;
        nextProviderAt = Math.max(
          response.blockedUntil || 0,
          Date.now() + providerBackoff(failures),
        );
        code = /^[A-Z][A-Z0-9_]{0,79}$/.test(response.result.error || "")
          ? response.result.error!
          : "QUERY_FAILED";
        status = `Fonte indisponível: ${target.provider} (${code}). Nova tentativa após a pausa.`;
      } else {
        code = unconfirmed ? "ID_JOVEM_UNCONFIRMED" : "OK";
        const found = await recordResult(
          monitor,
          config,
          target.provider,
          target.date,
          response.result,
        );
        status = unconfirmed
          ? `${target.provider}: consulta concluída; cota ID Jovem online não confirmada. Nenhum aviso gerado.`
          : found
            ? `Oportunidade encontrada em ${target.provider}; aviso salvo`
            : `${target.provider}: nenhuma nova oferta nos critérios`;
        if (response.limited) status += " (consulta parcial)";
        if (target.provider === "Gontijo")
          status = "Gontijo: sem confirmação automática de disponibilidade";
      }
    } catch (error) {
      code = diagnosticCode(error);
      failures = reservation.failures + 1;
      nextProviderAt = Date.now() + providerBackoff(failures);
      status = `Falha na consulta a ${target.provider} (${code}); nova tentativa agendada`;
    }
    await db()
      .prepare("UPDATE query_runs SET completed_at=?,code=? WHERE id=?")
      .run(Date.now(), code, runId);
    await db()
      .prepare("DELETE FROM query_runs WHERE started_at<?")
      .run(Date.now() - 30 * 86400000);
    await db()
      .prepare("UPDATE providers SET next_at=?,failures=? WHERE id=?")
      .run(nextProviderAt, failures, target.provider);
    await db()
      .prepare(
        "UPDATE monitors SET cursor=?,checked_at=?,status=? WHERE id=? AND active=1 AND config=?",
      )
      .run(
        reservation.cursor + 1,
        Date.now(),
        status,
        monitor.id,
        monitor.config,
      );
    return true;
  }
  return false;
}
