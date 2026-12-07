import { reportedDate } from "../shared/location";
import { commercialCard, decimalPrice } from "../shared/raw-contracts";
import type { ResultItem } from "../shared/types";

/**
 * Águia Branca renders results server side (SAP Hybris). Each trip has a hidden
 * `offeringlist-info-*` block with structured values (departure, arrival, class,
 * price, free seats, ISO departure with offset) plus a visible card. When that
 * layout stops matching, the parser reports `layout_changed` instead of "no trips".
 */
export type AguiaParseOutcome =
  "trips" | "empty" | "unknown_route" | "blocked" | "layout_changed";

export interface AguiaParseResult {
  outcome: AguiaParseOutcome;
  resultados: ResultItem[];
  candidates: number;
  rejected: number;
  /** Sold out, not sold online or connection trips: valid cards we do not offer. */
  soldOut: number;
  notSold: number;
  connections: number;
  duplicates: number;
  detalhes?: string;
}

const CARD_REGEX =
  /<[a-z]+\b[^>]*class="[^"]*\by_fareResultTravelOption\b[^"]*"[\s\S]*?(?=<[a-z]+\b[^>]*class="[^"]*\by_fareResultTravelOption\b[^"]*"|<\/main>|$)/g;

function field(card: string, name: string) {
  return card
    .match(new RegExp(`class="[^"]*\\b${name}"[^>]*>([^<]*)<`))?.[1]
    ?.replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Wall-clock difference between two "DD/MM/YYYY HH:MM" strings, DST independent. */
export function wallDuration(saida?: string, chegada?: string) {
  const parse = (value?: string) => {
    const m = value?.match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
    return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) : Number.NaN;
  };
  const diff = parse(chegada) - parse(saida);
  if (!Number.isFinite(diff) || diff <= 0) return undefined;
  return Math.round(diff / 60000);
}

export function formatAguiaDuration(minutes: number | undefined) {
  if (!minutes) return "Consulte site";
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}min`;
}

export function normalizeServiceClass(value: string | undefined) {
  return value?.replace(/\s+/g, " ").trim() || undefined;
}

function priceOf(card: string) {
  const dataPrice = card.match(/data-price="([\d.]+)"/)?.[1];
  if (dataPrice) {
    const parsed = decimalPrice.safeParse(dataPrice).data;
    return parsed !== undefined && parsed >= 0 ? parsed : undefined;
  }
  const text = card.match(/R\$(?:&nbsp;|\s)*([\d.,]+)/i)?.[1];
  if (!text || !/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{2})?$/.test(text))
    return undefined;
  const parsed = decimalPrice.safeParse(
    text.replace(/\./g, "").replace(",", "."),
  ).data;
  return parsed !== undefined && parsed >= 0 ? parsed : undefined;
}

export function parseAguiaHtml(
  html: string,
  ctx: {
    dataIso: string;
    origem: string;
    origemUF: string;
    destino: string;
    destinoUF: string;
    url: string;
  },
): AguiaParseResult {
  const base: AguiaParseResult = {
    outcome: "trips",
    resultados: [],
    candidates: 0,
    rejected: 0,
    soldOut: 0,
    notSold: 0,
    connections: 0,
    duplicates: 0,
  };
  const allCards = html.match(CARD_REGEX) || [];
  // Each trip is rendered twice (hidden data block + a "flight-option" visual wrapper).
  // Drop the wrapper when the structured block for the same service id exists.
  const serviceId = (card: string) => card.match(/\sid="service-([^"]+)"/)?.[1];
  const structured = new Set(
    allCards.filter((card) => field(card, "saida")).map(serviceId),
  );
  const cards = allCards.filter((card) => {
    const id = serviceId(card);
    return !id || !!field(card, "saida") || !structured.has(id);
  });
  if (cards.length > 1000) throw new Error("PROVIDER_INVALID_RESPONSE");
  const origem = `${ctx.origem} - ${ctx.origemUF}`;
  const destino = `${ctx.destino} - ${ctx.destinoUF}`;
  const seen = new Set<string>();

  for (const card of cards) {
    base.candidates++;
    const saidaCompleta = field(card, "saida");
    const chegadaCompleta = field(card, "chegada");
    const classe = normalizeServiceClass(
      field(card, "classe") || field(card, "descClass"),
    );
    let empresa = field(card, "empresa") || "Águia Branca";
    if (/aguia\s*branca/i.test(empresa)) empresa = "Águia Branca";
    else
      empresa = empresa.replace(
        /\b([A-ZÀ-Ý])([A-ZÀ-Ý]+)\b/g,
        (_, first: string, rest: string) => first + rest.toLowerCase(),
      );

    if (field(card, "vende") === "false") {
      base.notSold++;
      continue;
    }
    if (field(card, "hasConexao") === "true") {
      base.connections++;
      continue;
    }

    const horarioPartida = saidaCompleta?.slice(-5);
    const horarioChegada = chegadaCompleta?.slice(-5);
    const minutes = wallDuration(saidaCompleta, chegadaCompleta);
    const shown = card
      .match(/class="[^"]*tempo-viagem-val[^"]*"[^>]*>\s*(\d+)h(\d{2})?/)
      ?.slice(1);
    const duracao = formatAguiaDuration(
      minutes ?? (shown ? Number(shown[0]) * 60 + Number(shown[1] ?? 0) : 0),
    );

    const freeText = field(card, "assentos-livres");
    const free =
      freeText && /^\d+$/.test(freeText) ? Number(freeText) : undefined;
    const price = priceOf(card);
    if (
      !commercialCard.safeParse({
        price,
        departure: horarioPartida,
        arrival: horarioChegada,
      }).success
    ) {
      base.rejected++;
      continue;
    }
    if (free === 0) {
      // Listed but sold out: it is not an offer the traveller can buy.
      base.soldOut++;
      continue;
    }

    const tripId = field(card, "servico");
    const key = [tripId, saidaCompleta, classe, price].join("|");
    if (seen.has(key)) {
      base.duplicates++;
      continue;
    }
    seen.add(key);

    const iso = field(card, "departureISOFormat");
    const departureAt =
      iso && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(iso) ? Date.parse(iso) : NaN;

    base.resultados.push({
      empresa,
      horario: horarioPartida,
      chegada: horarioChegada,
      arrivalDate: chegadaCompleta
        ? reportedDate(chegadaCompleta, "") || undefined
        : undefined,
      duracao,
      valor: `R$ ${price!.toFixed(2).replace(".", ",")}`,
      valorNumerico: price,
      classe,
      tipoGratuidade: "nenhuma",
      vagasIdJovem: 0,
      poltronasLivres: free,
      providerTripId: tripId && /^[\w-]+$/.test(tripId) ? tripId : undefined,
      departureAt: Number.isFinite(departureAt) ? departureAt : undefined,
      origem,
      destino,
      data: reportedDate(saidaCompleta, ctx.dataIso),
      linkCompra: ctx.url,
    });
  }

  if (!cards.length) {
    // Fallback: dataLayer ecommerce items (price + departure only).
    const itemPushRegex =
      /"item_sku"\s*:\s*'([^']+)'[\s\S]*?"price"\s*:\s*'([^']+)'[\s\S]*?"item_category"\s*:\s*'([^']+)'/g;
    for (const m of html.matchAll(itemPushRegex)) {
      base.candidates++;
      const price = decimalPrice.safeParse(m[2]).data ?? Number.NaN;
      const dataHora = m[3];
      const horaPartida = dataHora.slice(-5);
      if (base.candidates > 1000) throw new Error("PROVIDER_INVALID_RESPONSE");
      if (
        !Number.isFinite(price) ||
        !commercialCard.safeParse({ price, departure: horaPartida }).success
      ) {
        base.rejected++;
        continue;
      }
      base.resultados.push({
        empresa: "Águia Branca",
        horario: horaPartida,
        chegada: undefined,
        duracao: "Consulte site",
        valor: `R$ ${price.toFixed(2).replace(".", ",")}`,
        valorNumerico: price,
        providerTripId: m[1],
        tipoGratuidade: "nenhuma",
        vagasIdJovem: 0,
        origem,
        destino,
        data: reportedDate(dataHora, ctx.dataIso),
        linkCompra: ctx.url,
      });
    }
  }

  if (base.resultados.length) return base;

  if (base.candidates > 0) {
    // Cards exist: either all are unavailable (valid) or the markup changed.
    if (
      base.rejected === 0 ||
      base.soldOut + base.notSold + base.connections > 0
    )
      return { ...base, outcome: "empty" };
    return {
      ...base,
      outcome: "layout_changed",
      detalhes:
        "A Águia Branca exibiu viagens, mas nenhuma com preço e horário legíveis (layout pode ter mudado).",
    };
  }
  if (/<title>\s*Ônibus de\s+para\b/i.test(html))
    return { ...base, outcome: "unknown_route" };
  if (/N(?:&atilde;|ã)o encontramos resultados para a sua busca/i.test(html))
    return { ...base, outcome: "empty" };
  if (/access denied|captcha|just a moment|request blocked/i.test(html))
    return { ...base, outcome: "blocked" };
  return {
    ...base,
    outcome: "layout_changed",
    detalhes:
      "A Águia Branca respondeu, mas sem viagens nem aviso de 'sem resultados' reconhecível (layout pode ter mudado).",
  };
}
