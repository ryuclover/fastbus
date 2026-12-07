import { monitoredFetch } from "../../monitoring/providers/request-budget";
import { diagnosticCode } from "../../monitoring/runtime/diagnostics";
import type { ResultItem, ScraperResult } from "../shared/types";

/**
 * Pássaro Marron: o site usa uma API própria (Parse) aberta, com a chave pública que a própria
 * página carrega. Uma consulta resolve a estação de origem, confere o destino e lista as saídas.
 */
const API = "https://producao-api-dex.passaromarron.com.br/api/functions";
const APP_ID = "VSeT2cgRWbGuR9nNQ0aM8mtz0GJmMp0f0p526phh";
const CHANNEL = "passaroMarron";

type Station = { city?: string; state?: string; station?: string };
type Ticket = {
  departure?: { iso?: string };
  arrival?: { iso?: string };
  class?: string;
  company?: string;
  value?: number;
  remainingSeats?: number;
  timeOfTravel?: string;
  service?: string;
};

const plain = (text: string) =>
  text.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();

async function call<T>(name: string, body: unknown): Promise<T> {
  const response = await monitoredFetch(`${API}/${name}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Parse-Application-Id": APP_ID,
    },
    body: JSON.stringify(body),
    timeoutMs: 12000,
  });
  if ([401, 403, 429].includes(response.status))
    throw new Error("PROVIDER_BLOCKED");
  if (!response.ok) throw new Error(`HTTP_${response.status}`);
  const data = (await response.json()) as { result?: T };
  if (data?.result === undefined) throw new Error("PROVIDER_INVALID_RESPONSE");
  return data.result;
}

/** Entre as estações da cidade, prefere o grupo "(TODOS)"; sem ele, a única estação exata. */
export function pickStation(
  stations: Station[],
  city: string,
  uf: string,
): string | null {
  const wanted = plain(city);
  const inState = stations.filter(
    (s) => s.station && (s.state || "").toUpperCase() === uf.toUpperCase(),
  );
  const group = inState.find((s) => s.station!.includes("(TODOS)"));
  if (group) return group.station!;
  const exact = inState.filter((s) => plain(s.city || "") === wanted);
  return exact.length === 1 ? exact[0].station! : null;
}

export function ticketsToResults(
  tickets: Ticket[],
  origem: string,
  origemUF: string,
  destino: string,
  destinoUF: string,
  dataIso: string,
  siteUrl: string,
): ResultItem[] {
  const items: ResultItem[] = [];
  for (const t of tickets) {
    // O "Z" das datas é só um rótulo: o horário é o local do embarque.
    const departure = t.departure?.iso;
    if (
      typeof t.value !== "number" ||
      !Number.isFinite(t.value) ||
      t.value < 0 ||
      !departure
    )
      continue;
    items.push({
      empresa: t.company || "Pássaro Marron",
      providerTripId: t.service,
      horario: departure.slice(11, 16),
      chegada: t.arrival?.iso?.slice(11, 16),
      arrivalDate: t.arrival?.iso?.slice(0, 10),
      duracao: t.timeOfTravel
        ? t.timeOfTravel.replace(/^0/, "").replace(":", "h ") + "min"
        : undefined,
      valor: `R$ ${t.value.toFixed(2).replace(".", ",")}`,
      valorNumerico: t.value,
      classe: t.class,
      tipoGratuidade: "nenhuma",
      vagasIdJovem: 0,
      poltronasLivres:
        typeof t.remainingSeats === "number" ? t.remainingSeats : undefined,
      origem: `${origem} - ${origemUF}`,
      destino: `${destino} - ${destinoUF}`,
      data: departure.slice(0, 10) || dataIso,
      linkCompra: siteUrl,
    });
  }
  return items;
}

export async function scrapePassaroMarron(
  origem: string,
  origemUF: string,
  destino: string,
  destinoUF: string,
  dataIso: string,
  idJovem = false,
): Promise<ScraperResult> {
  const siteUrl = "https://www.passaromarron.com.br/";
  const base = {
    vagasIdJovem: 0,
    siteUrl,
    empresa: "Pássaro Marron",
    provedor: "PassaroMarron" as const,
    dataConsultada: dataIso,
  };
  if (idJovem)
    return {
      ...base,
      disponivel: false,
      detalhes:
        "Pássaro Marron: o benefício ID Jovem precisa ser solicitado no site oficial.",
      resultados: [],
      outcome: "manual",
      error: "MANUAL_ONLY",
    };
  try {
    const from = pickStation(
      await call<Station[]>("getStation", {
        origin: plain(origem),
        channel: CHANNEL,
      }),
      origem,
      origemUF,
    );
    if (!from) return notOperated(base);
    const to = pickStation(
      await call<Station[]>("getDestination", {
        origin: from,
        destination: plain(destino),
        channel: CHANNEL,
      }),
      destino,
      destinoUF,
    );
    if (!to) return notOperated(base);
    const found = await call<{ tickets?: Ticket[] }>("getTickets", {
      origin: from,
      destination: to,
      departure: dataIso,
      isReturn: false,
      uIP: "0.0.0.0",
      channel: CHANNEL,
    });
    const resultados = ticketsToResults(
      Array.isArray(found?.tickets) ? found.tickets : [],
      origem,
      origemUF,
      destino,
      destinoUF,
      dataIso,
      siteUrl,
    );
    return {
      ...base,
      disponivel: resultados.length > 0,
      detalhes: resultados.length
        ? `${resultados.length} opção(ões) encontradas na Pássaro Marron.`
        : "Pássaro Marron não tem horários nesta rota e data.",
      resultados,
    };
  } catch (error) {
    return {
      ...base,
      disponivel: false,
      detalhes: "Falha ao consultar a Pássaro Marron.",
      resultados: [],
      error: diagnosticCode(error),
      outcome: "failed",
    };
  }
}

function notOperated(base: {
  vagasIdJovem: number;
  siteUrl: string;
  empresa: string;
  provedor: "PassaroMarron";
  dataConsultada: string;
}): ScraperResult {
  return {
    ...base,
    disponivel: false,
    detalhes: "A Pássaro Marron não opera esta rota.",
    resultados: [],
    error: "COVERAGE_NOT_IMPLEMENTED",
  };
}
