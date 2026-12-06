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
import { publicSearchSchema, type PublicSearchResult } from "./public-search";

/** Raw answers the FastBus extension read in the visitor's own browser. */
export const browserSearchSchema = z
  .object({
    search: publicSearchSchema,
    trips: z.array(z.unknown()).max(1000),
    pages: z.record(z.string().max(80), z.string().max(600_000)).optional(),
    offset: z.number().int().min(0).max(1000).default(0),
  })
  .strict();
export type BrowserSearchInput = z.infer<typeof browserSearchSchema>;
export const BROWSER_SEARCH_BODY_LIMIT = 3_500_000;

export type BrowserSearchAnswer =
  { need: string[] } | { result: PublicSearchResult };

/**
 * Interprets what the visitor's browser collected. Nothing is stored or shared: the answer goes
 * back only to the caller, so no one can use this to put prices in the public cache.
 */
export async function browserSearch(
  input: BrowserSearchInput,
  client: string,
): Promise<BrowserSearchAnswer> {
  const { search } = input;
  if (search.provider !== "ClickBus")
    throw new HttpError(400, "Esta fonte não usa a extensão.");
  if (!(await rateLimit(`browser-search:${client}`, 40, 10 * 60_000)))
    throw new HttpError(
      429,
      "Muitas buscas em pouco tempo. Aguarde alguns minutos e tente novamente.",
    );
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
