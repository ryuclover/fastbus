import { setTimeout as sleep } from "node:timers/promises";
import { today } from "../alerts/schema";
import {
  cachedEntry,
  publicSearch,
  publicSearchSchema,
  type PublicSearchInput,
} from "./public-search";
import { providerBlockedUntil } from "../providers/provider-health";
import type { ProvedorId } from "../../../types/providers";
import type { Query } from "../alerts/types";

const corridors: Array<[string, string]> = [
  ["Rio de Janeiro::RJ", "Sao Paulo::SP"],
  ["Belo Horizonte::MG", "Sao Paulo::SP"],
  ["Rio de Janeiro::RJ", "Belo Horizonte::MG"],
  ["Curitiba::PR", "Sao Paulo::SP"],
  ["Florianopolis::SC", "Curitiba::PR"],
  ["Florianopolis::SC", "Porto Alegre::RS"],
  ["Sao Paulo::SP", "Brasilia::DF"],
  ["Belo Horizonte::MG", "Brasilia::DF"],
  ["Goiania::GO", "Brasilia::DF"],
  ["Rio de Janeiro::RJ", "Vitoria::ES"],
  ["Salvador::BA", "Feira de Santana::BA"],
  ["Recife::PE", "Joao Pessoa::PB"],
];
/** The busiest corridors in both directions; their answers also serve as the fallback when a source fails. */
export const popularRoutes: Array<[string, string]> = corridors.flatMap(
  ([a, b]) => [
    [a, b],
    [b, a],
  ],
);
/** Only sources that answer reliably without a browser and tolerate light traffic. */
export const warmProviders: ProvedorId[] = [
  "Buser",
  "Guanabara",
  "Embarca",
  "AguiaBranca",
];
/** Today and the next two days. */
export const WARM_DAYS = 3;
/** A warmed answer is renewed once it is older than this. */
export const REWARM_AFTER_MS = 3 * 3600_000;
/** A failed attempt is not retried before this, even by the next call of the same round. */
export const RETRY_FAILED_MS = 45 * 60_000;

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000)
    .toISOString()
    .slice(0, 10);

type Item = { input: PublicSearchInput; age: number };

/**
 * Spreads requests: never the same source twice in a row (while another has items left), always
 * drawing from the source with the most work left, and avoiding neighbours on the same route.
 */
export function interleave<T extends { provider: string; key: string }>(
  items: T[],
): T[] {
  const byProvider = new Map<string, T[]>();
  for (const item of items)
    byProvider.set(item.provider, [
      ...(byProvider.get(item.provider) ?? []),
      item,
    ]);
  const out: T[] = [];
  while (out.length < items.length) {
    const last = out[out.length - 1];
    const options = [...byProvider.entries()]
      .filter(([, list]) => list.length)
      .sort((a, b) => b[1].length - a[1].length);
    const [, list] =
      options.find(([provider]) => provider !== last?.provider) ?? options[0];
    const i = Math.max(
      0,
      list.findIndex((item) => item.key !== last?.key),
    );
    out.push(...list.splice(i, 1));
  }
  return out;
}

/**
 * What still needs a visit, oldest answer first (never-seen first), shuffled among equals and
 * interleaved so consecutive requests go to different sources.
 */
export async function pendingWarmups(
  now = Date.now(),
  random: () => number = Math.random,
) {
  const items: Item[] = [];
  for (let day = 0; day < WARM_DAYS; day++)
    for (const [origin, destination] of popularRoutes)
      for (const provider of warmProviders) {
        const parsed = publicSearchSchema.safeParse({
          origin,
          destination,
          date: addDays(today(), day),
          provider,
        });
        if (!parsed.success) continue;
        const entry = await cachedEntry(parsed.data);
        const failed = entry?.state === "failed" || entry?.state === "blocked";
        const due = !entry
          ? true
          : failed
            ? entry.checkedAt < now - RETRY_FAILED_MS
            : entry.checkedAt < now - REWARM_AFTER_MS;
        if (due) items.push({ input: parsed.data, age: entry?.checkedAt ?? 0 });
      }
  items.sort((a, b) => a.age - b.age || random() - 0.5);
  // Shuffle inside each age bucket so every round visits routes in a different order.
  for (let i = items.length - 1; i > 0; i--) {
    if (items[i].age !== items[i - 1].age) continue;
    const j = Math.floor(random() * (i + 1));
    if (items[j].age === items[i].age)
      [items[i], items[j]] = [items[j], items[i]];
  }
  return interleave(
    items.map((item) => ({
      ...item,
      provider: item.input.provider,
      key: `${item.input.origin}>${item.input.destination}`,
    })),
  ).map((item) => item.input);
}

/**
 * Warms the cache for the next days. Sequential, spaced with jitter, resumable: each call picks
 * up whatever is still due and stops at the deadline, so a round can span several calls.
 */
export async function prewarmPopularRoutes(
  deadline = Date.now() + 230_000,
  query?: Query,
  spacingMs = 2500,
) {
  const queue = await pendingWarmups();
  let warmed = 0,
    skipped = 0,
    done = 0;
  for (const input of queue) {
    if (Date.now() > deadline)
      return { warmed, skipped, pending: queue.length - done, complete: false };
    done++;
    if (await providerBlockedUntil(input.provider)) {
      skipped++;
      continue;
    }
    try {
      const result = await publicSearch(input, "prewarm", query, {
        warm: true,
      });
      if (!result.cached) {
        warmed++;
        await sleep(spacingMs + Math.random() * spacingMs);
      }
    } catch {
      skipped++;
    }
  }
  return { warmed, skipped, pending: 0, complete: true };
}
