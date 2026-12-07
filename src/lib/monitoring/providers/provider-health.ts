import { db } from "../../server/db/database";
import {
  PROVIDER_CAPABILITIES,
  providerIds,
  type ProvedorId,
} from "../../../types/providers";
import type { ScraperResult } from "../../scrapers/shared/types";

const WINDOW_MS = 24 * 3600_000;
/** Codes that mean "the source answered", even if there is nothing to show. */
const healthyCodes = new Set([
  "COVERAGE_NOT_IMPLEMENTED",
  "ID_JOVEM_UNCONFIRMED",
]);

export type ProviderState =
  "working" | "unstable" | "down" | "blocked" | "manual" | "unknown";
export type ProviderStatus = {
  id: ProvedorId;
  name: string;
  state: ProviderState;
  /** Short, user-facing explanation. */
  label: string;
  description: string;
  lastOkAt: number | null;
  lastFailAt: number | null;
  blockedUntil: number | null;
  okCount: number;
  failCount: number;
};
type Row = {
  id: string;
  last_ok_at: number | null;
  last_fail_at: number | null;
  last_code: string | null;
  blocked_until: number;
  ok_count: number;
  fail_count: number;
  window_start: number;
};

/** True when the source responded properly, so the scraper itself is healthy. */
export function resultIsHealthy(result: ScraperResult, blockedUntil = 0) {
  if (blockedUntil) return false;
  if (result.outcome === "manual") return null; // guidance only: says nothing
  if (result.error) return healthyCodes.has(result.error) ? true : false;
  return result.outcome !== "failed" && result.outcome !== "blocked";
}

/** Best effort: health bookkeeping must never break a search. */
export async function recordProviderOutcome(
  provider: string,
  result: ScraperResult,
  blockedUntil = 0,
  now = Date.now(),
) {
  try {
    const healthy = resultIsHealthy(result, blockedUntil);
    if (healthy === null) return;
    const row = (await db()
      .prepare("SELECT * FROM provider_health WHERE id=?")
      .get(provider)) as Row | undefined;
    const reset = !row || row.window_start <= now - WINDOW_MS;
    await db()
      .prepare(
        "INSERT OR REPLACE INTO provider_health(id,last_ok_at,last_fail_at,last_code,blocked_until,ok_count,fail_count,window_start) VALUES (?,?,?,?,?,?,?,?)",
      )
      .run(
        provider,
        healthy ? now : (row?.last_ok_at ?? null),
        healthy ? (row?.last_fail_at ?? null) : now,
        healthy ? null : (result.error || "PROVIDER_FAILED").slice(0, 80),
        // A straggler that succeeds must not erase a cooldown set by a newer block.
        Math.max(
          row && row.blocked_until > now ? row.blocked_until : 0,
          healthy ? 0 : blockedUntil,
        ),
        (reset ? 0 : (row?.ok_count ?? 0)) + (healthy ? 1 : 0),
        (reset ? 0 : (row?.fail_count ?? 0)) + (healthy ? 0 : 1),
        reset ? now : (row?.window_start ?? now),
      );
  } catch {
    /* ignored */
  }
}

export function deriveState(
  row: Row | undefined,
  provider: ProvedorId,
  now = Date.now(),
) {
  const capability = PROVIDER_CAPABILITIES[provider];
  if (capability.isManualGuidanceOnly)
    return { state: "manual" as const, label: "Só orientação" };
  if (row && row.blocked_until > now)
    return { state: "blocked" as const, label: "Bloqueada temporariamente" };
  const fresh = row && row.window_start > now - WINDOW_MS;
  if (!row || !fresh || row.ok_count + row.fail_count === 0)
    return {
      state: "unknown" as const,
      label: "Ainda sem verificação recente",
    };
  const lastOk = row.last_ok_at ?? 0,
    lastFail = row.last_fail_at ?? 0;
  if (lastOk >= lastFail)
    return { state: "working" as const, label: "Funcionando" };
  if (row.ok_count > 0)
    return { state: "unstable" as const, label: "Instável" };
  return { state: "down" as const, label: "Fora do ar" };
}

export async function providerStatuses(
  now = Date.now(),
): Promise<ProviderStatus[]> {
  let rows: Row[] = [];
  try {
    rows = (await db().prepare("SELECT * FROM provider_health").all()) as Row[];
  } catch {
    /* table not available yet */
  }
  return providerIds.map((id) => {
    const row = rows.find((r) => r.id === id);
    const { state, label } = deriveState(row, id, now);
    const capability = PROVIDER_CAPABILITIES[id];
    return {
      id,
      name: capability.name,
      state,
      label,
      description: capability.description,
      lastOkAt: row?.last_ok_at ?? null,
      lastFailAt: row?.last_fail_at ?? null,
      blockedUntil: row && row.blocked_until > now ? row.blocked_until : null,
      okCount: row?.ok_count ?? 0,
      failCount: row?.fail_count ?? 0,
    };
  });
}
export async function providerBlockedUntil(provider: string, now = Date.now()) {
  try {
    const row = (await db()
      .prepare("SELECT blocked_until FROM provider_health WHERE id=?")
      .get(provider)) as { blocked_until: number } | undefined;
    return row && row.blocked_until > now ? row.blocked_until : 0;
  } catch {
    return 0;
  }
}
