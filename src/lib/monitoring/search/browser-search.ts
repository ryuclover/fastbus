import { z } from "zod";
import { rateLimit } from "../../server/database";
import { HttpError } from "../../server/http";
import {
  converterTripsClickBus,
  resolverSlugClickBus,
} from "../../scrapers/clickbus/client";
import {
  isClickBusChallengeHtml,
  parseClickBusTripPage,
} from "../../scrapers/clickbus/benefits";
import type { ScraperResult } from "../../scrapers/types";
import type { MonitorConfig } from "../alerts/schema";
import { tripsFromResult } from "./manual-search";
import {
  publicResultFrom,
  publicSearchSchema,
  type PublicSearchResult,
} from "./public-search";
import { adaptadoresProvedores } from "../../services/provedores";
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

/** Runs the regular provider scraper, with every HTTP call answered by the visitor's browser. */
async function remoteSearch(
  input: BrowserSearchInput,
): Promise<BrowserSearchAnswer> {
  const { search } = input;
  const [origem, origemUF] = search.origin.split("::");
  const [destino, destinoUF] = search.destination.split("::");
  const session = newRemoteSession(input.responses);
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
    result: publicResultFrom(
      search,
      result,
      budget.blockedUntil,
      budget.limited,
    ),
  };
}

async function clickBusSearch(
  input: BrowserSearchInput,
): Promise<BrowserSearchAnswer> {
  const { search } = input;
  const [origem, origemUF] = search.origin.split("::");
  const [destino, destinoUF] = search.destination.split("::");
  const benefit = search.benefit !== "any";
  const from = await resolverSlugClickBus(origem, origemUF);
  const to = await resolverSlugClickBus(destino, destinoUF);
  const siteUrl = new URL(`https://www.clickbus.com.br/onibus/${from}/${to}`);
  siteUrl.searchParams.set("departureDate", search.date);
  if (benefit) siteUrl.searchParams.set("gratuity", "true");

  const wanted = new Set<string>();
  const pages = input.pages;
  const convert = () =>
    converterTripsClickBus(
      input.trips,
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
      input.offset,
    );
  const converted = await convert();
  // First round of an ID Jovem search: say which trip pages the browser still has to read.
  if (benefit && !pages && wanted.size) return { need: [...wanted] };

  const result: ScraperResult = {
    disponivel: converted.resultados.length > 0,
    vagasIdJovem: 0,
    detalhes: "",
    siteUrl: siteUrl.toString(),
    provedor: "ClickBus",
    empresa: "ClickBus",
    dataConsultada: search.date,
    resultados: converted.resultados,
    coverage: converted.coverage,
  };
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
  const manualOnly =
    benefit &&
    !trips.length &&
    input.trips.some((trip) => {
      const options = (trip as { options?: Record<string, unknown> } | null)
        ?.options;
      return (
        options?.isGratuityTrip === true && options.hasGratuityCheckout !== true
      );
    });
  const partial = !!(converted.partial || converted.unconfirmed);
  return {
    result: {
      provider: "ClickBus",
      date: search.date,
      state: trips.length ? "ok" : "empty",
      code: trips.length ? "BROWSER_EXTENSION" : "BROWSER_EXTENSION_EMPTY",
      detail: trips.length
        ? `${trips.length} opção(ões) lidas pelo seu navegador${partial ? "; verificação parcial das cotas" : ""}.`
        : benefit && converted.coverage.checked > 0 && !converted.unconfirmed
          ? `Sem vagas de ID Jovem nas ${converted.coverage.checked} viagens verificadas${manualOnly ? "; outras exigem solicitação manual do benefício no site" : ""}.`
          : manualOnly
            ? "Há viagens com ID Jovem, mas o benefício precisa ser solicitado manualmente no site."
            : partial
              ? "Não deu para confirmar vagas nas viagens verificadas."
              : "Nenhuma passagem encontrada pela sua conexão.",
      siteUrl: siteUrl.toString(),
      trips,
      partial,
      checkedAt: Date.now(),
      cached: false,
    },
  };
}
