import { z } from "zod";
import { db, rateLimit } from "../../server/db/database";
export { clientKey } from "../../server/auth/client-key";
import { HttpError } from "../../server/http";
import { cidadesSugeridas, valorCidade } from "../../client/cidades-sugeridas";
import { providerIds, type ProvedorId } from "../../../types/providers";
import type { SearchTrip } from "../../../types/manual-search";
import type {
  AcquisitionOutcome,
  ScraperResult,
} from "../../scrapers/shared/types";
import { today, type MonitorConfig } from "../alerts/schema";
import { queryProvider } from "../providers/query-provider";
import type { Query } from "../alerts/types";
import { tripsFromResult } from "./manual-search";
import { providerBlockedUntil } from "../providers/provider-health";
import {
  fetchRouteReference,
  type ClickBusRouteReference,
} from "../../scrapers/clickbus/route-reference";

/** Fresh results are reused for 30 min; older ones still serve as a fallback. */
const FRESH_MS = 30 * 60_000;
const STALE_MS = 12 * 3600_000;
const FAILURE_MS = 60_000;
const REFERENCE_MS = 6 * 3600_000;
const cities = new Set(cidadesSugeridas.map(valorCidade));
const city = z
  .string()
  .refine((value) => cities.has(value), "Selecione uma cidade da lista.");
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return (
      Number.isFinite(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  }, "Data inválida.");

export const publicSearchSchema = z
  .object({
    origin: city,
    destination: city,
    date: isoDate,
    provider: z.enum(providerIds),
    benefit: z.enum(["any", "id50", "id100"]).default("any"),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.origin === value.destination)
      ctx.addIssue({ code: "custom", message: "Origem e destino iguais." });
    if (value.date < today())
      ctx.addIssue({ code: "custom", message: "A data já passou." });
    if (
      value.date >
      new Date(Date.now() + 366 * 86400000).toISOString().slice(0, 10)
    )
      ctx.addIssue({ code: "custom", message: "Data distante demais." });
    if (
      value.benefit !== "any" &&
      value.origin.split("::")[1] === value.destination.split("::")[1]
    )
      ctx.addIssue({
        code: "custom",
        message: "Para ID Jovem, selecione cidades em estados diferentes.",
      });
  });
export type PublicSearchInput = z.infer<typeof publicSearchSchema>;

export type PublicSearchState =
  | "ok"
  | "empty"
  | "manual"
  | "unsupported"
  | "reference"
  | "blocked"
  | "failed";
export type PublicSearchResult = {
  provider: ProvedorId;
  date: string;
  state: PublicSearchState;
  code: string;
  detail: string;
  siteUrl: string;
  trips: SearchTrip[];
  partial: boolean;
  checkedAt: number;
  cached: boolean;
  /** True when an older answer is shown because the source failed just now. */
  stale?: boolean;
  freshUntil?: number;
  /** Route-level reference price (no date, no times) for sources that block searches. */
  reference?: ClickBusRouteReference;
  retryAt?: number;
};

function stateOf(
  outcome: AcquisitionOutcome | undefined,
  error: string | undefined,
  hasTrips: boolean,
  blockedUntil: number,
): PublicSearchState {
  if (blockedUntil || outcome === "blocked") return "blocked";
  if (outcome === "manual") return "manual";
  if (error === "COVERAGE_NOT_IMPLEMENTED") return "unsupported";
  if (error === "ID_JOVEM_UNCONFIRMED") return "empty";
  if (error || outcome === "failed") return "failed";
  return hasTrips ? "ok" : "empty";
}

export function searchConfig(input: PublicSearchInput): MonitorConfig {
  return {
    origin: input.origin,
    destination: input.destination,
    startDate: input.date,
    endDate: input.date,
    maxPrice: 10000,
    intervalMinutes: 1440,
    benefit: input.benefit,
    providers: [input.provider],
  };
}
/** Turns one provider answer into what the public search returns (no cache, no health update). */
export function publicResultFrom(
  input: PublicSearchInput,
  result: ScraperResult,
  blockedUntil: number,
  limited: boolean,
): PublicSearchResult {
  const trips = result.error
    ? []
    : tripsFromResult(
        result,
        input.provider,
        input.date,
        searchConfig(input),
        200,
      );
  trips.sort((a, b) => a.price - b.price);
  return {
    provider: input.provider,
    date: input.date,
    state: stateOf(
      result.outcome,
      result.error,
      trips.length > 0,
      blockedUntil,
    ),
    code:
      result.error ||
      result.outcome ||
      (trips.length ? "PROVIDER_OK" : "PROVIDER_EMPTY"),
    detail: result.detalhes || "",
    siteUrl: result.siteUrl || "",
    trips,
    partial: !!(
      limited ||
      result.coverage?.partial ||
      result.validation?.state === "partial"
    ),
    checkedAt: Date.now(),
    cached: false,
    retryAt: blockedUntil || undefined,
  };
}

type Cached = PublicSearchResult & { freshUntil: number };
async function readCache(key: string) {
  const row = (await db()
    .prepare("SELECT payload FROM public_cache WHERE key=? AND expires_at>?")
    .get(key, Date.now())) as { payload: string } | undefined;
  return row ? (JSON.parse(row.payload) as Cached) : null;
}
async function writeCache(
  key: string,
  value: PublicSearchResult,
  freshMs: number,
  keepMs: number,
) {
  const stored: Cached = { ...value, freshUntil: Date.now() + freshMs };
  await db()
    .prepare(
      "INSERT OR REPLACE INTO public_cache(key,payload,expires_at) VALUES (?,?,?)",
    )
    .run(key, JSON.stringify(stored), Date.now() + keepMs);
  if (Math.random() < 0.05)
    await db()
      .prepare("DELETE FROM public_cache WHERE expires_at<?")
      .run(Date.now());
}

/** ClickBus refuses automated trip searches; its public route page still has a reference price. */
async function clickBusReference(input: PublicSearchInput) {
  const key = `ref|${input.origin}|${input.destination}`;
  const cached = await readCache(key);
  if (cached?.reference) return cached.reference;
  const [origem, origemUF] = input.origin.split("::");
  const [destino, destinoUF] = input.destination.split("::");
  const reference = await fetchRouteReference(
    origem,
    origemUF,
    destino,
    destinoUF,
  );
  if (reference)
    await writeCache(
      key,
      {
        provider: "ClickBus",
        date: input.date,
        state: "reference",
        code: "ROUTE_REFERENCE",
        detail: "",
        siteUrl: reference.url,
        trips: [],
        partial: false,
        checkedAt: Date.now(),
        cached: false,
        reference,
      },
      REFERENCE_MS,
      REFERENCE_MS,
    );
  return reference;
}

/** Answers from an older observation, labelled as such, when the source cannot answer now. */
function fromStale(stale: Cached | null, reason: PublicSearchResult) {
  if (!stale || !stale.trips.length) return null;
  return {
    ...stale,
    cached: true,
    stale: true,
    detail: `${reason.state === "blocked" ? "A fonte está em pausa" : "A fonte não respondeu agora"}; mostrando a última consulta bem-sucedida.`,
    retryAt: reason.retryAt,
  } satisfies PublicSearchResult;
}

const inflight = new Map<string, Promise<PublicSearchResult>>();

export type PublicSearchOptions = {
  /** Internal warm-up: skips the per-visitor limit and keeps the answer fresh for longer. */
  warm?: boolean;
};
/** Warmed answers stay fresh long enough to cover the gap between warm-up rounds. */
export const WARM_FRESH_MS = 4 * 3600_000;

export function publicCacheKey(input: PublicSearchInput) {
  return [
    input.provider,
    input.origin,
    input.destination,
    input.date,
    input.benefit,
  ].join("|");
}
/** What the cache holds for this search, without touching the source. */
export async function cachedEntry(input: PublicSearchInput) {
  const entry = await readCache(publicCacheKey(input));
  return entry
    ? {
        state: entry.state,
        freshUntil: entry.freshUntil,
        checkedAt: entry.checkedAt,
      }
    : null;
}

/** One provider and one date, no account. Cached, rate limited and block-aware. */
export async function publicSearch(
  input: PublicSearchInput,
  client: string,
  query: Query = queryProvider,
  options: PublicSearchOptions = {},
): Promise<PublicSearchResult> {
  const cacheKey = publicCacheKey(input);
  const cached = await readCache(cacheKey);
  if (cached && cached.freshUntil > Date.now())
    return { ...cached, cached: true };

  if (
    !options.warm &&
    !(await rateLimit(`public-search:${client}`, 60, 10 * 60_000))
  )
    throw new HttpError(
      429,
      "Muitas buscas em pouco tempo. Aguarde alguns minutos e tente novamente.",
    );

  // Identical searches that arrive together share one provider request.
  const running = inflight.get(cacheKey);
  if (running) return { ...(await running) };
  const job = refresh(input, cacheKey, cached, query, options).finally(() =>
    inflight.delete(cacheKey),
  );
  inflight.set(cacheKey, job);
  return job;
}

async function refresh(
  input: PublicSearchInput,
  cacheKey: string,
  cached: Cached | null,
  query: Query,
  options: PublicSearchOptions = {},
): Promise<PublicSearchResult> {
  const freshMs = options.warm ? WARM_FRESH_MS : FRESH_MS;
  const unavailable = async (
    result: PublicSearchResult,
  ): Promise<PublicSearchResult> => {
    const older = fromStale(cached, result);
    if (older) return older;
    if (
      input.provider === "ClickBus" &&
      input.benefit === "any" &&
      (result.state === "blocked" ||
        result.state === "failed" ||
        result.state === "manual")
    ) {
      const reference = await clickBusReference(input);
      if (reference)
        return {
          ...result,
          state: "reference",
          code: "ROUTE_REFERENCE",
          detail:
            "A ClickBus não permite consulta automática de horários. Este é o menor preço listado para a rota; veja datas e horários no site.",
          siteUrl: reference.url,
          reference,
        };
    }
    return result;
  };

  const blockedUntil = await providerBlockedUntil(input.provider);
  if (blockedUntil)
    return unavailable({
      provider: input.provider,
      date: input.date,
      state: "blocked",
      code: "PROVIDER_BLOCKED",
      detail:
        "A fonte limitou o acesso e está em pausa para não insistirmos. Tente de novo mais tarde.",
      siteUrl: "",
      trips: [],
      partial: false,
      checkedAt: Date.now(),
      cached: false,
      retryAt: blockedUntil,
    });

  const config = searchConfig(input);
  const response = await query(config, input.provider, input.date);
  const output = publicResultFrom(
    input,
    response.result,
    response.blockedUntil || 0,
    !!response.limited,
  );
  const { state } = output;
  if (state === "failed" || state === "blocked") {
    // Failures are cached briefly so a broken source is not hammered by retries. The cached
    // value is the final answer (with the ClickBus reference, if any); a stale fallback is
    // never overwritten, so the last good answer stays available.
    const final = await unavailable(output);
    if (!final.stale) await writeCache(cacheKey, final, FAILURE_MS, FAILURE_MS);
    return final;
  }
  if (state === "manual" && input.provider === "ClickBus") {
    // Guidance only: add the public route price so the screen still has something to show.
    const final = await unavailable(output);
    await writeCache(cacheKey, final, freshMs, STALE_MS);
    return final;
  }
  await writeCache(cacheKey, output, freshMs, STALE_MS);
  return output;
}
