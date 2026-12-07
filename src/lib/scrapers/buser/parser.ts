import { commercialCard } from "../shared/raw-contracts";
import type { OfferStop, ResultItem } from "../shared/types";

/**
 * Buser renders its search page with Nuxt SSR. Two sources inside the HTML are used:
 *  - the visible `.grupo-novo-card` cards (price, times, class, terminals), and
 *  - the `__NUXT_DATA__` payload (devalue format) with the real operator, exact ISO
 *    timestamps, trip id and the sale model (bus vs. flights).
 * The payload is only used to ENRICH cards; prices always come from the card the
 * customer actually sees.
 */

export type BuserParseOutcome = "trips" | "empty" | "layout_changed";

export interface BuserParseResult {
  outcome: BuserParseOutcome;
  resultados: ResultItem[];
  candidates: number;
  rejected: number;
  skipped: number;
  /** Number of cards enriched with the real operator from the payload. */
  enriched: number;
  detalhes?: string;
}

interface NuxtTrip {
  id?: string;
  company?: string;
  departureIso?: string;
  arrivalIso?: string;
  durationMs?: number;
  seatKey: string;
  flight: boolean;
}

const CARD_OPEN = /<div\b[^>]*\bclass="[^"]*\bgrupo-novo-card\b[^"]*"[^>]*>/g;

export function decodeEntities(value: string) {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/** Canonical key so "Semi-leito" (card) equals "semi leito" (payload). */
export function seatKey(label: string | undefined | null) {
  const key = (label ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  // Payload says "leito cama individual", the card says "Cama Individual".
  return key.replace(/^leito (?=cama)/, "").replace(/ /g, "");
}

function nuxtTrips(html: string): NuxtTrip[] {
  const match = html.match(
    /<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/,
  );
  if (!match) return [];
  let data: unknown;
  try {
    data = JSON.parse(match[1]);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const read = (ref: unknown): unknown =>
    typeof ref === "number" && ref >= 0 && ref < data.length
      ? (data as unknown[])[ref]
      : undefined;
  const text = (ref: unknown) => {
    const value = read(ref);
    return typeof value === "string" ? value.trim() : undefined;
  };
  const trips: NuxtTrip[] = [];
  for (const entry of data) {
    if (
      !entry ||
      typeof entry !== "object" ||
      Array.isArray(entry) ||
      !("datetime_ida" in entry) ||
      !("company_name" in entry)
    )
      continue;
    const row = entry as Record<string, unknown>;
    const duration = read(row.duracao_ida);
    trips.push({
      id: text(row.id),
      company:
        text(row.company_name) || text(row.company_friendly_name) || undefined,
      departureIso: text(row.datetime_ida),
      arrivalIso: text(row.chegada_ida),
      durationMs:
        typeof duration === "number" && duration > 0 ? duration : undefined,
      seatKey: seatKey(text(row.tipo_assento)),
      flight:
        read(row.modelo_operacao) === "aereo" ||
        !!text(row.extra_mkp_flight_number),
    });
  }
  return trips;
}

function clock(iso: string | undefined) {
  return iso?.match(/T(\d{2}:\d{2})/)?.[1];
}

function inferYear(day: number, month: number, anchor: string) {
  const [year, anchorMonth] = anchor.split("-").map(Number);
  // A trip listed for 'anchor' may arrive in January when anchor is in December.
  return month < anchorMonth - 6
    ? year + 1
    : month > anchorMonth + 6
      ? year - 1
      : year;
}

function isoFromCardDay(label: string | undefined, anchor: string) {
  const match = label?.match(/(\d{1,2})\/(\d{1,2})/);
  if (!match) return undefined;
  const day = Number(match[1]);
  const month = Number(match[2]);
  if (day < 1 || day > 31 || month < 1 || month > 12) return undefined;
  const year = inferYear(day, month, anchor);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function formatDuration(minutes: number) {
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}min`;
}

function stop(city: string, terminal: string | undefined): OfferStop {
  return { city, id: null, terminal: terminal || null };
}

/** True when the page itself says there are no departures (not a layout failure). */
export function buserSaysEmpty(html: string) {
  return (
    /\b0\s+hor(?:á|&aacute;|a)rios\s+de\s+(?:ô|&ocirc;|o)nibus\s+encontrados/i.test(
      html,
    ) ||
    /N(?:ã|&atilde;|a)o\s+encontramos\s+hor(?:á|&aacute;|a)rios/i.test(html)
  );
}

export function parseBuserHtml(
  html: string,
  ctx: {
    date: string;
    origem: string;
    origemUF: string;
    destino: string;
    destinoUF: string;
    url: string;
  },
): BuserParseResult {
  const opens = [...html.matchAll(CARD_OPEN)].map((m) => m.index ?? 0);
  const empty: BuserParseResult = {
    outcome: "empty",
    resultados: [],
    candidates: 0,
    rejected: 0,
    skipped: 0,
    enriched: 0,
  };
  if (!opens.length) {
    if (buserSaysEmpty(html)) return empty;
    return {
      ...empty,
      outcome: "layout_changed",
      detalhes:
        "A Buser respondeu, mas nenhum card de viagem nem aviso de 'sem horários' foi reconhecido (layout pode ter mudado).",
    };
  }
  if (opens.length > 1000) throw new Error("PROVIDER_INVALID_RESPONSE");

  const trips = nuxtTrips(html);
  const index = new Map<string, NuxtTrip[]>();
  for (const trip of trips) {
    if (trip.flight) continue;
    const key = [trip.departureIso?.slice(0, 16), seatKey(trip.seatKey)].join(
      "|",
    );
    const bucket = index.get(key) ?? [];
    bucket.push(trip);
    index.set(key, bucket);
  }

  const resultados: ResultItem[] = [];
  const seen = new Set<string>();
  let rejected = 0;
  let skipped = 0;
  let enriched = 0;
  const origem = `${ctx.origem} - ${ctx.origemUF}`;
  const destino = `${ctx.destino} - ${ctx.destinoUF}`;

  opens.forEach((start, i) => {
    const card = html.slice(start, opens[i + 1] ?? html.length);
    const horarios = [
      ...card.matchAll(/ird-hora[^>]*>\s*(\d{2}:\d{2})\s*</g),
    ].map((m) => m[1]);
    const dias = [
      ...card.matchAll(/ird-dia[^>]*>\s*(?:<span[^>]*>)?\s*([^<]*)</g),
    ].map((m) => decodeEntities(m[1]));
    const priceMatch = card.match(
      /class="[^"]*\bp-preco\b[^"]*"[^>]*>\s*R\$\s*([\d.,]+)\s*</,
    );
    if (!priceMatch || horarios.length < 2) {
      rejected++;
      return;
    }
    const priceText = priceMatch[1];
    if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{2})?$/.test(priceText)) {
      rejected++;
      return;
    }
    const price = Number(priceText.replace(/\./g, "").replace(",", "."));
    if (
      !commercialCard.safeParse({
        price,
        departure: horarios[0],
        arrival: horarios[1],
      }).success
    ) {
      rejected++;
      return;
    }

    const departureDate = isoFromCardDay(dias[0], ctx.date) ?? ctx.date;
    if (departureDate !== ctx.date) {
      // The page also lists neighbouring-day departures; they are not this date.
      skipped++;
      return;
    }
    const arrivalDate = isoFromCardDay(dias[1], ctx.date) ?? departureDate;

    const classe = decodeEntities(
      card.match(/class="mr-half"[^>]*>([^<]+)</)?.[1] ?? "",
    );
    const terminals = [
      ...card.matchAll(
        /ir-endereco is-(origem|destino)[^>]*>\s*<p[^>]*>([^<]*)</g,
      ),
    ].map((m) => [m[1], decodeEntities(m[2])] as const);
    const originTerminal = terminals.find(([kind]) => kind === "origem")?.[1];
    const destinationTerminal = terminals.find(
      ([kind]) => kind === "destino",
    )?.[1];

    const durationMs = Number(card.match(/duracao-ida="(\d+)"/)?.[1]);
    const durationText = decodeEntities(
      card.match(/duracao-ida[^>]*>\s*(\d+h(?:\d+m(?:in)?)?)\s*</)?.[1] ?? "",
    );
    const durationMinutes =
      Number.isFinite(durationMs) && durationMs > 0
        ? Math.round(durationMs / 60000)
        : 0;

    const seats = Number(
      card.match(/(\d+)\s+vagas?\s+dispon[ií]veis/i)?.[1] ??
        card.match(/(\d+)\s+vagas?\s+dispon(?:&iacute;|í)veis/i)?.[1],
    );

    // Enrichment from the payload: the real operator, exact instants, trip id.
    const candidates = (
      index.get(
        [`${departureDate}T${horarios[0]}`, seatKey(classe)].join("|"),
      ) ?? []
    ).filter((trip) => clock(trip.arrivalIso) === horarios[1]);
    const byDuration = durationMinutes
      ? candidates.filter(
          (trip) =>
            trip.durationMs === undefined ||
            Math.round(trip.durationMs / 60000) === durationMinutes,
        )
      : candidates;
    const pool = byDuration.length ? byDuration : candidates;
    const companies = new Set(pool.map((trip) => trip.company));
    const trip = pool.length >= 1 && companies.size === 1 ? pool[0] : undefined;
    // Same operator but several trip ids means we cannot tell which id this card is.
    const unambiguousId = pool.length === 1 ? trip : undefined;
    if (trip?.company) enriched++;

    const departureAt = unambiguousId?.departureIso
      ? parseWithOffset(unambiguousId.departureIso)
      : undefined;
    const arrivalAt = unambiguousId?.arrivalIso
      ? parseWithOffset(unambiguousId.arrivalIso)
      : undefined;
    const key = [
      trip?.company,
      departureDate,
      horarios[0],
      horarios[1],
      classe,
      price,
      originTerminal,
      destinationTerminal,
    ].join("|");
    if (seen.has(key)) {
      skipped++;
      return;
    }
    seen.add(key);

    resultados.push({
      empresa: trip?.company || "Buser",
      horario: horarios[0],
      chegada: horarios[1],
      arrivalDate: arrivalDate !== departureDate ? arrivalDate : undefined,
      duracao: durationMinutes
        ? formatDuration(durationMinutes)
        : durationText || undefined,
      valor: `R$ ${price.toFixed(2).replace(".", ",")}`,
      valorNumerico: price,
      classe: classe || undefined,
      tipoGratuidade: "nenhuma",
      vagasIdJovem: 0,
      poltronasLivres: Number.isFinite(seats) ? seats : undefined,
      providerTripId: unambiguousId?.id,
      departureAt:
        departureAt && Number.isFinite(departureAt) ? departureAt : undefined,
      arrivalAt:
        arrivalAt && Number.isFinite(arrivalAt) ? arrivalAt : undefined,
      originStop: stop(ctx.origem, originTerminal),
      destinationStop: stop(ctx.destino, destinationTerminal),
      origem,
      destino,
      data: departureDate,
      linkCompra: ctx.url,
    });
  });

  if (!resultados.length && rejected === opens.length)
    return {
      outcome: "layout_changed",
      resultados,
      candidates: opens.length,
      rejected,
      skipped,
      enriched,
      detalhes:
        "A Buser exibiu cards, mas nenhum com preço e horários legíveis (layout pode ter mudado).",
    };
  return {
    outcome: resultados.length ? "trips" : "empty",
    resultados,
    candidates: opens.length,
    rejected,
    skipped,
    enriched,
  };
}

/** Instants without an explicit offset would be read in the server's zone, so they are ignored. */
function parseWithOffset(iso: string) {
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(iso)) return undefined;
  const time = Date.parse(iso);
  return Number.isFinite(time) ? time : undefined;
}
