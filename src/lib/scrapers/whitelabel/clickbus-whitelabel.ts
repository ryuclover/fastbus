import { clickBusSlug } from "../clickbus/slug";
import { canonicalCity } from "../shared/location";
import { monitoredFetch } from "../../monitoring/providers/request-budget";
import { diagnosticCode } from "../../monitoring/runtime/diagnostics";
import type { ResultItem, ScraperResult } from "../shared/types";

/**
 * Viações que vendem pela marca branca da ClickBus (Andorinha, Reunidas): a página da rota traz
 * as viagens em __NEXT_DATA__. Só preço comum; o benefício ID Jovem continua só orientação.
 */
export type WhiteLabel = {
  provider: "Andorinha" | "Reunidas";
  name: string;
  host: string;
};

type Departure = {
  price?: number;
  discountedPrice?: number;
  availableSeats?: number;
  duration?: { hours?: string };
  departure?: { schedule?: { date?: string; time?: string } };
  arrival?: { schedule?: { date?: string; time?: string } };
  serviceClass?: { name?: string };
  travelCompany?: { name?: string };
  tripUuids?: string[];
};

/** null: página inesperada; "none": a rota não existe nesta marca; lista: viagens (talvez vazia). */
export function parseWhiteLabelDepartures(
  html: string,
): Departure[] | "none" | null {
  const match = /id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!match) return null;
  try {
    const data = JSON.parse(match[1])?.props?.pageProps?.pageData;
    if (!data || typeof data !== "object") return null;
    // Rota que a marca não conhece: a página existe, mas não traz o bloco de viagens.
    const departures = data.trips?.departures;
    return Array.isArray(departures) ? departures : "none";
  } catch {
    return null;
  }
}

const hhmm = (time?: string) => (time ? time.slice(0, 5) : undefined);
const money = (value: number) => `R$ ${value.toFixed(2).replace(".", ",")}`;

export function whiteLabelResults(
  departures: Departure[],
  brand: WhiteLabel,
  origem: string,
  origemUF: string,
  destino: string,
  destinoUF: string,
  dataIso: string,
  siteUrl: string,
): ResultItem[] {
  const items: ResultItem[] = [];
  for (const trip of departures) {
    const price = trip.discountedPrice ?? trip.price;
    const date = trip.departure?.schedule?.date;
    const time = hhmm(trip.departure?.schedule?.time);
    if (typeof price !== "number" || !Number.isFinite(price) || price < 0)
      continue;
    if (!date || !time) continue;
    items.push({
      empresa: trip.travelCompany?.name || brand.name,
      providerTripId: trip.tripUuids?.[0],
      horario: time,
      chegada: hhmm(trip.arrival?.schedule?.time),
      arrivalDate: trip.arrival?.schedule?.date,
      duracao: trip.duration?.hours,
      valor: money(price),
      valorNumerico: price,
      classe: trip.serviceClass?.name,
      tipoGratuidade: "nenhuma",
      vagasIdJovem: 0,
      poltronasLivres:
        typeof trip.availableSeats === "number"
          ? trip.availableSeats
          : undefined,
      origem: `${origem} - ${origemUF}`,
      destino: `${destino} - ${destinoUF}`,
      data: date || dataIso,
      linkCompra: siteUrl,
    });
  }
  return items;
}

export async function scrapeWhiteLabel(
  brand: WhiteLabel,
  origem: string,
  origemUF: string,
  destino: string,
  destinoUF: string,
  dataIso: string,
  idJovem = false,
): Promise<ScraperResult> {
  // O hub "-todos" existe em algumas marcas e não em outras: tenta os dois formatos de slug.
  const plain = (c: string, u: string) => canonicalCity(c, u).key;
  const slugs = [
    [clickBusSlug(origem, origemUF), clickBusSlug(destino, destinoUF)],
    [plain(origem, origemUF), plain(destino, destinoUF)],
  ].filter(
    (pair, i, all) =>
      all.findIndex((o) => o[0] === pair[0] && o[1] === pair[1]) === i,
  );
  const urlFor = ([from, to]: string[]) =>
    `https://${brand.host}/onibus/${from}/${to}?departureDate=${dataIso}`;
  const siteUrl = urlFor(slugs[0]);
  const base = {
    vagasIdJovem: 0,
    siteUrl,
    empresa: brand.name,
    provedor: brand.provider,
    dataConsultada: dataIso,
  };
  if (idJovem)
    return {
      ...base,
      disponivel: false,
      detalhes: `${brand.name}: o benefício ID Jovem precisa ser solicitado no site oficial.`,
      resultados: [],
      outcome: "manual",
      error: "MANUAL_ONLY",
    };
  try {
    let departures: Departure[] | "none" | null = "none";
    let usedUrl = siteUrl;
    for (const pair of slugs) {
      usedUrl = urlFor(pair);
      const response = await monitoredFetch(usedUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "pt-BR,pt;q=0.9",
        },
        timeoutMs: 12000,
      });
      if (response.status === 404) {
        departures = "none";
        continue;
      }
      if ([401, 403, 429].includes(response.status))
        throw new Error("PROVIDER_BLOCKED");
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      departures = parseWhiteLabelDepartures(await response.text());
      if (departures !== "none") break;
    }
    if (departures === "none")
      return {
        ...base,
        disponivel: false,
        detalhes: `${brand.name} não opera esta rota.`,
        resultados: [],
        error: "COVERAGE_NOT_IMPLEMENTED",
      };
    if (!departures) throw new Error("PROVIDER_INVALID_RESPONSE");
    const resultados = whiteLabelResults(
      departures,
      brand,
      origem,
      origemUF,
      destino,
      destinoUF,
      dataIso,
      usedUrl,
    );
    return {
      ...base,
      disponivel: resultados.length > 0,
      detalhes: resultados.length
        ? `${resultados.length} opção(ões) encontradas na ${brand.name}.`
        : `${brand.name} não tem horários nesta rota e data.`,
      resultados,
    };
  } catch (error) {
    return {
      ...base,
      disponivel: false,
      detalhes: `Falha ao consultar ${brand.name}.`,
      resultados: [],
      error: diagnosticCode(error),
      outcome: "failed",
    };
  }
}
