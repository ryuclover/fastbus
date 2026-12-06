import { setTimeout as sleep } from "node:timers/promises";
import { today } from "../alerts/schema";
import { publicSearch, publicSearchSchema } from "./public-search";
import { providerBlockedUntil } from "../providers/provider-health";
import type { ProvedorId } from "../../../types/providers";
import type { Query } from "../alerts/engine";

/** The busiest corridors; their answers also serve as the fallback when a source fails. */
export const popularRoutes: Array<[string, string]> = [
  ["Rio de Janeiro::RJ", "Sao Paulo::SP"],
  ["Sao Paulo::SP", "Rio de Janeiro::RJ"],
  ["Belo Horizonte::MG", "Sao Paulo::SP"],
  ["Sao Paulo::SP", "Belo Horizonte::MG"],
  ["Rio de Janeiro::RJ", "Belo Horizonte::MG"],
];
/** Only sources that answer reliably without a browser and tolerate light traffic. */
const warmProviders: ProvedorId[] = [
  "Buser",
  "Guanabara",
  "Embarca",
  "AguiaBranca",
];
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000)
    .toISOString()
    .slice(0, 10);

/** Sequential and spaced: this is cache warming, not load. Stops at the deadline. */
export async function prewarmPopularRoutes(
  deadline = Date.now() + 230_000,
  query?: Query,
  spacingMs = 2500,
) {
  const dates = [addDays(today(), 1), addDays(today(), 7)];
  let warmed = 0,
    skipped = 0;
  for (const date of dates)
    for (const [origin, destination] of popularRoutes)
      for (const provider of warmProviders) {
        if (Date.now() > deadline) return { warmed, skipped, complete: false };
        if (await providerBlockedUntil(provider)) {
          skipped++;
          continue;
        }
        try {
          const input = publicSearchSchema.parse({
            origin,
            destination,
            date,
            provider,
          });
          const result = await publicSearch(input, "prewarm", query);
          if (!result.cached) {
            warmed++;
            await sleep(spacingMs);
          }
        } catch {
          skipped++;
        }
      }
  return { warmed, skipped, complete: true };
}
