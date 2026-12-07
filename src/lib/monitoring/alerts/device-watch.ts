import { randomUUID } from "node:crypto";
import { db } from "../../server/db/database";
import { unseal } from "../../server/auth/crypto";
import { clickBusSlug } from "../../scrapers/clickbus/slug";
import {
  scrapeClickBusFromBrowser,
  scrapeWithRemote,
  type BrowserSearchInput,
} from "../search/browser-search";
import type { MonitorConfig, MonitorRow } from "./schema";
import { targetFor } from "./matching";
import { recordResult } from "./recording";
import { diagnosticCode } from "../runtime/diagnostics";

/**
 * Alertas pelo computador da pessoa: o servidor escolhe a próxima consulta do monitor dela e
 * interpreta as respostas que a extensão baixou; o aviso nasce pelo mesmo caminho de sempre
 * (recordResult), então histórico, WhatsApp e e-mail continuam valendo.
 */
export type DeviceTask = {
  monitorId: string;
  cursor: number;
  provider: string;
  date: string;
  benefit: MonitorConfig["benefit"];
  label: string;
  /** ClickBus: a extensão abre a página oficial deste trajeto. */
  clickbus?: { from: string; to: string };
};

const city = (value: string) => value.split("::")[0];

/** Next query for this account's monitors, oldest-checked first; null when there is nothing to watch. */
export async function planDeviceTask(
  userId: string,
): Promise<DeviceTask | null> {
  const rows = (await db()
    .prepare(
      `SELECT m.*, r.cursor AS device_cursor FROM monitors m
       LEFT JOIN monitor_device_runs r ON r.monitor_id=m.id
       WHERE m.user_id=? AND m.active=1 ORDER BY COALESCE(r.checked_at,0) ASC LIMIT 20`,
    )
    .all(userId)) as (MonitorRow & { device_cursor: number | null })[];
  for (const monitor of rows) {
    const config = unseal<MonitorConfig>(monitor.config, monitor.id);
    const cursor = monitor.device_cursor ?? 0;
    const target = targetFor(config, cursor);
    if (!target) continue;
    const [from, fromUF] = config.origin.split("::");
    const [to, toUF] = config.destination.split("::");
    return {
      monitorId: monitor.id,
      cursor,
      provider: target.provider,
      date: target.date,
      benefit: config.benefit,
      label: `${city(config.origin)} → ${city(config.destination)}`,
      ...(target.provider === "ClickBus"
        ? {
            clickbus: {
              from: clickBusSlug(from, fromUF),
              to: clickBusSlug(to, toUF),
            },
          }
        : {}),
    };
  }
  return null;
}

export type DeviceWatchInput = {
  monitorId: string;
  cursor: number;
  trips?: unknown[];
  pages?: Record<string, string>;
  responses?: BrowserSearchInput["responses"];
};
export type DeviceWatchAnswer =
  | { fetch: unknown[] }
  | { need: string[] }
  | {
      done: true;
      found: boolean;
      blocked: boolean;
      retryAt?: number;
      status: string;
    };

export async function runDeviceTask(
  userId: string,
  input: DeviceWatchInput,
): Promise<DeviceWatchAnswer> {
  const monitor = (await db()
    .prepare("SELECT * FROM monitors WHERE id=? AND user_id=? AND active=1")
    .get(input.monitorId, userId)) as MonitorRow | undefined;
  if (!monitor)
    return {
      done: true,
      found: false,
      blocked: false,
      status: "Monitoramento não encontrado.",
    };
  const config = unseal<MonitorConfig>(monitor.config, monitor.id);
  const target = targetFor(config, input.cursor);
  if (!target)
    return {
      done: true,
      found: false,
      blocked: false,
      status: "Período encerrado.",
    };
  const search = {
    origin: config.origin,
    destination: config.destination,
    date: target.date,
    provider: target.provider as BrowserSearchInput["search"]["provider"],
    benefit: config.benefit,
  };
  const step =
    target.provider === "ClickBus"
      ? await scrapeClickBusFromBrowser(search, {
          trips: input.trips ?? [],
          pages: input.pages,
          offset: 0,
        })
      : await scrapeWithRemote(search, input.responses);
  if ("fetch" in step) return { fetch: step.fetch };
  if ("need" in step) return { need: step.need };

  const { scraped, blockedUntil } = step;
  const unconfirmed = scraped.error === "ID_JOVEM_UNCONFIRMED";
  const failed = (!!scraped.error && !unconfirmed) || !!blockedUntil;
  let found = false;
  let status: string;
  let code: string;
  if (failed) {
    code = /^[A-Z][A-Z0-9_]{0,79}$/.test(scraped.error || "")
      ? scraped.error!
      : "QUERY_FAILED";
    status = `Seu navegador não conseguiu consultar ${target.provider} (${code}). Nova tentativa na próxima rodada.`;
  } else {
    code = unconfirmed ? "ID_JOVEM_UNCONFIRMED" : "OK";
    try {
      found = await recordResult(
        monitor,
        config,
        target.provider,
        target.date,
        scraped,
      );
    } catch (error) {
      code = diagnosticCode(error);
    }
    status = unconfirmed
      ? `${target.provider}: verificado pelo seu navegador; cota ID Jovem online não confirmada.`
      : found
        ? `Oportunidade encontrada em ${target.provider} pelo seu navegador; aviso salvo`
        : `${target.provider}: verificado pelo seu navegador, nenhuma nova oferta nos critérios`;
  }
  const now = Date.now();
  await db()
    .prepare(
      "INSERT INTO query_runs(id,monitor_id,provider,travel_date,started_at,completed_at,code) VALUES (?,?,?,?,?,?,?)",
    )
    .run(
      randomUUID(),
      monitor.id,
      target.provider,
      target.date,
      now,
      now,
      code,
    );
  if (!failed) {
    // The next round moves on only after a real answer; a block retries the same query later.
    await db()
      .prepare(
        "INSERT INTO monitor_device_runs(monitor_id,cursor,checked_at) VALUES (?,?,?) ON CONFLICT(monitor_id) DO UPDATE SET cursor=excluded.cursor,checked_at=excluded.checked_at",
      )
      .run(monitor.id, input.cursor + 1, now);
  }
  await db()
    .prepare(
      "UPDATE monitors SET checked_at=?,status=? WHERE id=? AND active=1",
    )
    .run(now, status, monitor.id);
  return {
    done: true,
    found,
    blocked: !!blockedUntil,
    retryAt: blockedUntil || undefined,
    status,
  };
}
