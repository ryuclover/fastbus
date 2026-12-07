import { z } from "zod";
import { rateLimit } from "../../server/db/database";
import { HttpError } from "../../server/http";
import {
  converterTripsClickBus,
  resolverSlugClickBus,
} from "../../scrapers/clickbus/client";
import {
  isClickBusChallengeHtml,
  parseClickBusTripPage,
} from "../../scrapers/clickbus/benefits";
import type { ScraperResult } from "../../scrapers/shared/types";
import type { MonitorConfig } from "../alerts/schema";
import { tripsFromResult } from "./manual-search";
import {
  publicResultFrom,
  publicSearchSchema,
  type PublicSearchResult,
} from "./public-search";
import { adaptadoresProvedores } from "../../scrapers/registry";
import { withRequestBudget } from "../providers/request-budget";
import {
  newRemoteSession,
  runWithRemote,
  type RemoteRequest,
} from "../providers/remote-transport";
import { diagnosticCode } from "../runtime/diagnostics";

/** Raw answers the FastBus extension read in the visitor's own browser. */
export const browserSearchSchema = z
  .object({
    search: publicSearchSchema,
    trips: z.array(z.unknown()).max(1000).default([]),
    pages: z.record(z.string().max(80), z.string().max(600_000)).optional(),
    offset: z.number().int().min(0).max(1000).default(0),
    /** Answers the extension fetched for the requests a previous round asked for. */
    responses: z
      .record(
        z.string().max(400),
        z
          .object({
            status: z.number().int().min(100).max(599),
            contentType: z.string().max(200).optional(),
            retryAfter: z.string().max(100).optional(),
            date: z.string().max(100).optional(),
            body: z.string().max(3_000_000),
          })
          .strict(),
      )
      .refine((all) => Object.keys(all).length <= 40)
      .optional(),
  })
  .strict();
export type BrowserSearchInput = z.infer<typeof browserSearchSchema>;
export const BROWSER_SEARCH_BODY_LIMIT = 3_500_000;

export type BrowserSearchAnswer =
  | { need: string[] }
  | { fetch: RemoteRequest[] }
  | { result: PublicSearchResult };

/**
 * Interprets what the visitor's browser collected. Nothing is stored or shared: the answer goes
 * back only to the caller, so no one can use this to put prices in the public cache.
 */
export async function browserSearch(
  input: BrowserSearchInput,
  client: string,
): Promise<BrowserSearchAnswer> {
  // Only the first round of a search counts; follow-up rounds belong to the same search.
  if (
    !input.pages &&
    !input.responses &&
    !(await rateLimit(`browser-search:${client}`, 90, 10 * 60_000))
  )
    throw new HttpError(
      429,
      "Muitas buscas em pouco tempo. Aguarde alguns minutos e tente novamente.",
    );
  return input.search.provider === "ClickBus"
    ? clickBusSearch(input)
    : remoteSearch(input);
}

type SearchLike = BrowserSearchInput["search"];
export type ScrapeStep =
  | { need: string[] }
  | { fetch: RemoteRequest[] }
  | {
      scraped: ScraperResult;
      blockedUntil: number;
      limited: boolean;
      /** ClickBus: there are ID Jovem trips, but their benefit needs a manual request. */
      manualOnly?: boolean;
    };

/** Runs the regular provider scraper, with every HTTP call answered by the visitor's browser. */
export async function scrapeWithRemote(
  search: SearchLike,
  responses?: BrowserSearchInput["responses"],
): Promise<ScrapeStep> {
  const [origem, origemUF] = search.origin.split("::");
  const [destino, destinoUF] = search.destination.split("::");
  const session = newRemoteSession(responses);
  const { result, budget } = await withRequestBudget(() =>
    runWithRemote(session, async () => {
      try {
        return await adaptadoresProvedores[search.provider].consultar({
          origem,
          origemUF,
          destino,
          destinoUF,
          dataIso: search.date,
          idJovem: search.benefit !== "any",
        });
      } catch (error) {
        return {
          disponivel: false,
          vagasIdJovem: 0,
          detalhes: "Falha na consulta",
          siteUrl: "",
          provedor: search.provider,
          resultados: [],
          error: diagnosticCode(error),
          outcome: "failed" as const,
        };
      }
    }),
  );
  // Something is still missing: say what the browser has to fetch for the next round.
  if (session.needs.size) return { fetch: [...session.needs.values()] };
  return {
    scraped: result,
    blockedUntil: budget.blockedUntil,
    limited: budget.limited,
  };
}

async function remoteSearch(
  input: BrowserSearchInput,
): Promise<BrowserSearchAnswer> {
  const step = await scrapeWithRemote(input.search, input.responses);
  if ("fetch" in step || "need" in step) return step;
  return {
    result: publicResultFrom(
      input.search,
      step.scraped,
      step.blockedUntil,
      step.limited,
    ),
  };
}

/** ClickBus: trips seen by the browser plus, for ID Jovem, the trip pages it read. */
export async function scrapeClickBusFromBrowser(
  search: SearchLike,
  data: Pick<BrowserSearchInput, "trips" | "pages" | "offset">,
): Promise<ScrapeStep> {
  const [origem, origemUF] = search.origin.split("::");
  const [destino, destinoUF] = search.destination.split("::");
  const benefit = search.benefit !== "any";
  const from = await resolverSlugClickBus(origem, origemUF);
  const to = await resolverSlugClickBus(destino, destinoUF);
  const siteUrl = new URL(`https://www.clickbus.com.br/onibus/${from}/${to}`);
  siteUrl.searchParams.set("departureDate", search.date);
  if (benefit) siteUrl.searchParams.set("gratuity", "true");

  const wanted = new Set<string>();
  const pages = data.pages;
  const converted = await converterTripsClickBus(
    data.trips,
    origem,
    origemUF,
    destino,
    destinoUF,
    search.date,
    siteUrl.toString(),
    benefit,
    async (tripId) => {
      wanted.add(tripId);
      const html = pages?.[tripId];
      if (!html || isClickBusChallengeHtml(html)) return null;
      return parseClickBusTripPage(html, tripId);
    },
    data.offset,
  );
  // First round of an ID Jovem search: say which trip pages the browser still has to read.
  if (benefit && !pages && wanted.size) return { need: [...wanted] };
  const manualOnly =
    benefit &&
    !converted.resultados.length &&
    data.trips.some((trip) => {
      const options = (trip as { options?: Record<string, unknown> } | null)
        ?.options;
      return (
        options?.isGratuityTrip === true && options.hasGratuityCheckout !== true
      );
    });
  const partial = !!(converted.partial || converted.unconfirmed);
  return {
    scraped: {
      disponivel: converted.resultados.length > 0,
      vagasIdJovem: converted.resultados.reduce(
        (sum, item) => sum + (item.vagasIdJovem || 0),
        0,
      ),
      detalhes: "",
      siteUrl: siteUrl.toString(),
      provedor: "ClickBus",
      empresa: "ClickBus",
      dataConsultada: search.date,
      resultados: converted.resultados,
      coverage: converted.coverage,
      error:
        benefit && !converted.resultados.length && (partial || manualOnly)
          ? "ID_JOVEM_UNCONFIRMED"
          : undefined,
    },
    blockedUntil: 0,
    limited: false,
    manualOnly,
  };
}

async function clickBusSearch(
  input: BrowserSearchInput,
): Promise<BrowserSearchAnswer> {
  const { search } = input;
  const step = await scrapeClickBusFromBrowser(search, input);
  if ("need" in step || "fetch" in step) return step;
  const result = step.scraped;
  const siteUrl = result.siteUrl;
  const benefit = search.benefit !== "any";
  const config: MonitorConfig = {
    origin: search.origin,
    destination: search.destination,
    startDate: search.date,
    endDate: search.date,
    maxPrice: 10000,
    intervalMinutes: 1440,
    benefit: search.benefit,
    providers: ["ClickBus"],
  };
  const trips = tripsFromResult(result, "ClickBus", search.date, config, 200);
  trips.sort((a, b) => a.price - b.price);
  const manualOnly = !!step.manualOnly;
  const partial = !!(result.coverage?.partial || result.coverage?.unconfirmed);
  const checked = result.coverage?.checked ?? 0;
  return {
    result: {
      provider: "ClickBus",
      date: search.date,
      state: trips.length ? "ok" : "empty",
      code: trips.length ? "BROWSER_EXTENSION" : "BROWSER_EXTENSION_EMPTY",
      detail: trips.length
        ? `${trips.length} opção(ões) lidas pelo seu navegador${partial ? "; verificação parcial das cotas" : ""}.`
        : benefit && checked > 0 && !result.coverage?.unconfirmed
          ? `Sem vagas de ID Jovem nas ${checked} viagens verificadas${manualOnly ? "; outras exigem solicitação manual do benefício no site" : ""}.`
          : manualOnly
            ? "Há viagens com ID Jovem, mas o benefício precisa ser solicitado manualmente no site."
            : partial
              ? "Não deu para confirmar vagas nas viagens verificadas."
              : "Nenhuma passagem encontrada pela sua conexão.",
      siteUrl,
      trips,
      partial,
      checkedAt: Date.now(),
      cached: false,
    },
  };
}
