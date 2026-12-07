import { randomUUID } from "node:crypto";
import { brlCents, comparableCents } from "../../money";
import { localInstant } from "../../scrapers/shared/travel-time";
import { originZone } from "../../scrapers/shared/location-zone";
import type { ScraperResult } from "../../scrapers/shared/types";
import { db, transaction } from "../../server/db/database";
import { digest, seal } from "../../server/auth/crypto";
import type { MonitorConfig, MonitorRow } from "./schema";
import { matches, safePurchaseUrl } from "./matching";
import type { AlertPayload } from "./types";

/** Transforma o resultado de uma consulta em, no máximo, um aviso salvo. */
export async function recordResult(
  monitor: MonitorRow,
  config: MonitorConfig,
  provider: string,
  date: string,
  result: ScraperResult,
) {
  // Unavailable/error responses must never be interpreted as confirmed availability.
  if (result.error || !result.disponivel) return false;
  const candidates = result.resultados
    .filter(
      (item) =>
        (item.departureAt ??
          localInstant(date, item.horario, originZone(config.origin)) ??
          0) > Date.now() &&
        matches(item, config) &&
        safePurchaseUrl(item.linkCompra || result.siteUrl, provider),
    )
    .sort((a, b) => comparableCents(a)! - comparableCents(b)!);
  const best = candidates[0];
  if (!best) return false;
  const priceMinor = comparableCents(best)!;
  const fingerprint = digest(
    JSON.stringify([
      provider,
      date,
      best.empresa,
      best.horario,
      best.classe,
      best.tipoGratuidade,
    ]),
  );
  return await transaction(async () => {
    const owner = (await db()
      .prepare("SELECT active,config FROM monitors WHERE id=? AND user_id=?")
      .get(monitor.id, monitor.user_id)) as
      | {
          active: number;
          config: string;
        }
      | undefined;
    if (!owner?.active || owner.config !== monitor.config) return false;
    const previous = (await db()
      .prepare(
        "SELECT o.price, p.price_minor FROM observations o LEFT JOIN observation_prices p USING(monitor_id,fingerprint) WHERE o.monitor_id=? AND o.fingerprint=?",
      )
      .get(monitor.id, fingerprint)) as
      | {
          price: number;
          price_minor: number | null;
        }
      | undefined;
    // Notify on first detection or a meaningful price drop, never on the same offer repeatedly.
    const priorMinor =
      previous?.price_minor ?? (previous ? brlCents(previous.price) : null);
    if (
      priorMinor !== null &&
      (priceMinor >= priorMinor || priceMinor * 100 > priorMinor * 97)
    )
      return false;
    const id = randomUUID();
    const payload: AlertPayload = {
      departureAt:
        best.departureAt ??
        localInstant(date, best.horario, originZone(config.origin)) ??
        undefined,
      providerTripId: best.providerTripId,
      evidence: best.evidence,
      origin: config.origin,
      destination: config.destination,
      date,
      departure: best.horario || "Consulte a fonte",
      company: best.empresa,
      provider,
      price: priceMinor / 100,
      priceMinor,
      benefit: best.tipoGratuidade || "nenhuma",
      url: safePurchaseUrl(best.linkCompra || result.siteUrl, provider)!,
      observedAt: best.evidence?.observedAt ?? Date.now(),
    };
    await db()
      .prepare(
        "INSERT INTO observations(monitor_id,fingerprint,price) VALUES (?,?,?) ON CONFLICT(monitor_id,fingerprint) DO UPDATE SET price=excluded.price",
      )
      .run(monitor.id, fingerprint, payload.price);
    await db()
      .prepare(
        "INSERT INTO observation_prices(monitor_id,fingerprint,price_minor) VALUES(?,?,?) ON CONFLICT(monitor_id,fingerprint) DO UPDATE SET price_minor=excluded.price_minor",
      )
      .run(monitor.id, fingerprint, priceMinor);
    await db()
      .prepare(
        "INSERT INTO alerts(id,user_id,monitor_id,payload,next_at,created_at) VALUES (?,?,?,?,?,?)",
      )
      .run(
        id,
        monitor.user_id,
        monitor.id,
        seal(payload, id),
        Date.now(),
        Date.now(),
      );
    return true;
  });
}
