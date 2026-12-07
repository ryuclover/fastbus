import { reportedDate } from "../shared/location";
import { embarcaTrip, parseRows } from "../shared/raw-contracts";
import { monitoredFetch } from "../../monitoring/providers/request-budget";
import { diagnosticCode } from "../../monitoring/runtime/diagnostics";
import { ResultItem, ScraperResult } from "../shared/types";

function normalizarTexto(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
}

function montarSlugEmbarca(cidade: string, uf: string): string {
  const nomeLimpo = normalizarTexto(cidade);
  const ufLimpa = uf.toLowerCase().trim();

  // Polos metropolitanos com múltiplos terminais mapeados com sufixo -todos pela Embarca.ai
  if (nomeLimpo === "belo-horizonte" && ufLimpa === "mg") {
    return "belo-horizonte-todos";
  }
  const polosComTodos = new Set(["rio-de-janeiro", "sao-paulo"]);
  if (polosComTodos.has(nomeLimpo)) {
    return `${nomeLimpo}-${ufLimpa}-todos`;
  }

  return `${nomeLimpo}-${ufLimpa}`;
}

/**
 * A API atual (/api/trips) devolve { trips: [...] } com nomes novos
 * (seats_available, duration_minutes, gratuityTypes). Normaliza para o formato
 * que o contrato e o parser ja conhecem, sem sobrescrever campos legados.
 */
export function normalizarTripEmbarca(raw: any): any {
  if (!raw || typeof raw !== "object") return raw;
  const t = { ...raw };
  if (t.available_seats === undefined && t.seats_available !== undefined) {
    t.available_seats = t.seats_available;
  }
  if (t.gratuity_types === undefined && t.gratuityTypes !== undefined) {
    // Entradas sinteticas (category_id "generated_gratuity") quebrariam o contrato.
    t.gratuity_types = Array.isArray(t.gratuityTypes)
      ? t.gratuityTypes.filter(
          (g: any) => !g || typeof g.category_id !== "string",
        )
      : t.gratuityTypes;
  }
  if (
    t.hours === undefined &&
    typeof t.duration_minutes === "number" &&
    t.duration_minutes >= 0
  ) {
    const h = Math.floor(t.duration_minutes / 60);
    const m = t.duration_minutes % 60;
    t.hours = `${h}h`;
    if (m) t.minutes = `${m}min`;
  }
  return t;
}

export function processarTripsEmbarca(
  trips: any[],
  origem: string,
  origemUF: string,
  destino: string,
  destinoUF: string,
  dataIso: string,
  siteUrl: string,
  idJovem: boolean,
): ResultItem[] {
  const resultados: ResultItem[] = [];

  // MODO COMERCIAL PADRÃO (idJovem = false)
  if (!idJovem) {
    for (const t of trips) {
      const empresa = t.operator_name || t.operator?.name || "Embarca.ai";
      const partida = t.departure_at ? t.departure_at.slice(11, 16) : undefined;
      const chegada = t.arrival_at ? t.arrival_at.slice(11, 16) : undefined;
      const duracao =
        t.hours && t.minutes
          ? `${t.hours} ${t.minutes}`
          : t.hours
            ? `${t.hours}`
            : "Consulte site";
      const classe = t.seat_class || t.group || undefined;
      const precoNumerico =
        typeof t.price === "number" ? t.price : parseFloat(t.price);
      if (!Number.isFinite(precoNumerico) || precoNumerico < 0) continue;

      resultados.push({
        empresa,
        providerTripId: t.id == null ? undefined : String(t.id),
        departureAt:
          t.departure_at && /(?:Z|[+-]\d{2}:\d{2})$/.test(t.departure_at)
            ? Date.parse(t.departure_at)
            : undefined,
        horario: partida,
        chegada,
        arrivalDate: t.arrival_at?.slice(0, 10),
        arrivalAt:
          t.arrival_at && /(?:Z|[+-]\d{2}:\d{2})$/.test(t.arrival_at)
            ? Date.parse(t.arrival_at)
            : undefined,
        duracao,
        valor: `R$ ${precoNumerico.toFixed(2).replace(".", ",")}`,
        valorNumerico: precoNumerico,
        classe,
        tipoGratuidade: "nenhuma",
        vagasIdJovem: 0,
        poltronasLivres: t.available_seats ?? undefined,
        origem: `${origem} - ${origemUF}`,
        destino: `${destino} - ${destinoUF}`,
        data: reportedDate(t.departure_at, dataIso, origem + "::" + origemUF),
        linkCompra: siteUrl,
      });
    }
    return resultados;
  }

  // MODO ID JOVEM ESTRITO (falso negativo preferível a falso positivo)
  for (const t of trips) {
    const classeRaw = (t.seat_class || t.group || "").toUpperCase();
    const isConvencional = ["CONVENCIONAL", "CONV"].includes(classeRaw.trim());

    // Requisito 1: Apenas linhas de serviço CONVENCIONAL
    if (!isConvencional) continue;

    // Requisito 2: Array gratuity_types obrigatório
    const gratuityTypes = Array.isArray(t.gratuity_types)
      ? t.gratuity_types
      : [];
    if (gratuityTypes.length === 0) continue;

    const empresa = t.operator_name || t.operator?.name || "Embarca.ai";
    const partida = t.departure_at ? t.departure_at.slice(11, 16) : undefined;
    const chegada = t.arrival_at ? t.arrival_at.slice(11, 16) : undefined;
    const duracao =
      t.hours && t.minutes
        ? `${t.hours} ${t.minutes}`
        : t.hours
          ? `${t.hours}`
          : "Consulte site";
    const nomeClasse = t.seat_class || t.group || undefined;
    const poltronasLivres = t.available_seats ?? undefined;

    // Require a numeric quota; eligibility flags are not confirmed seats.
    const cota100Obj = gratuityTypes.find((g: any) => {
      if (typeof g !== "object" || !g) return false;
      // category_id não identifica o benefício (5 é "Idoso 50%"): vale só o nome da cota.
      const label =
        `${g.type ?? ""} ${g.description ?? ""} ${g.name ?? ""}`.toLowerCase();
      const isIdJovem =
        g.subcategory === "young_100" || label.includes("id jovem (100%)");
      const vagas = g.available_seats_quantity ?? g.available;
      return isIdJovem && typeof vagas === "number" && vagas > 0;
    });

    // Buscar cota de 50% ID Jovem com vagas reais (> 0)
    const cota50Obj = gratuityTypes.find((g: any) => {
      if (typeof g !== "object" || !g) return false;
      // category_id não identifica o benefício (5 é "Idoso 50%"): vale só o nome da cota.
      const label =
        `${g.type ?? ""} ${g.description ?? ""} ${g.name ?? ""}`.toLowerCase();
      const isIdJovem =
        g.subcategory === "young_50" || label.includes("id jovem (50%)");
      const vagas = g.available_seats_quantity ?? g.available;
      return isIdJovem && typeof vagas === "number" && vagas > 0;
    });

    if (!cota100Obj && !cota50Obj) continue;

    // 1. Cota ID Jovem 100%
    if (cota100Obj) {
      const vagas100 =
        cota100Obj.available_seats_quantity ?? cota100Obj.available;
      const taxa =
        cota100Obj?.total_price != null
          ? parseFloat(cota100Obj.total_price)
          : NaN;
      resultados.push({
        empresa,
        providerTripId: t.id == null ? undefined : String(t.id),
        departureAt:
          t.departure_at && /(?:Z|[+-]\d{2}:\d{2})$/.test(t.departure_at)
            ? Date.parse(t.departure_at)
            : undefined,
        horario: partida,
        chegada,
        arrivalDate: t.arrival_at?.slice(0, 10),
        arrivalAt:
          t.arrival_at && /(?:Z|[+-]\d{2}:\d{2})$/.test(t.arrival_at)
            ? Date.parse(t.arrival_at)
            : undefined,
        duracao,
        // Sem valor informado, a tarifa da cota de 100% é zero (só taxas, se houver).
        valor: taxa > 0 ? `R$ ${taxa.toFixed(2).replace(".", ",")}` : "R$ 0,00",
        valorNumerico: Number.isFinite(taxa) ? taxa : 0,
        totalMinor: Number.isFinite(taxa) ? Math.round(taxa * 100) : undefined,
        classe: `${nomeClasse} (100% ID Jovem)`,
        tipoGratuidade: "id_jovem_100",
        vagasIdJovem: vagas100,
        poltronasLivres,
        origem: `${origem} - ${origemUF}`,
        destino: `${destino} - ${destinoUF}`,
        data: reportedDate(t.departure_at, dataIso, origem + "::" + origemUF),
        linkCompra: siteUrl,
      });
    }

    // 2. Cota ID Jovem 50%
    if (cota50Obj) {
      const vagas50 =
        cota50Obj.available_seats_quantity ?? cota50Obj.available ?? 1;
      const preco50 =
        cota50Obj.total_price != null ? parseFloat(cota50Obj.total_price) : NaN;
      // Sem valor confirmado para a cota de 50%, não há como saber se a vaga é comprável.
      if (!(preco50 > 0)) continue;
      resultados.push({
        empresa,
        providerTripId: t.id == null ? undefined : String(t.id),
        departureAt:
          t.departure_at && /(?:Z|[+-]\d{2}:\d{2})$/.test(t.departure_at)
            ? Date.parse(t.departure_at)
            : undefined,
        horario: partida,
        chegada,
        arrivalDate: t.arrival_at?.slice(0, 10),
        arrivalAt:
          t.arrival_at && /(?:Z|[+-]\d{2}:\d{2})$/.test(t.arrival_at)
            ? Date.parse(t.arrival_at)
            : undefined,
        duracao,
        valor:
          preco50 > 0
            ? `R$ ${preco50.toFixed(2).replace(".", ",")}`
            : "50% Desconto",
        valorNumerico: preco50,
        totalMinor: Number.isFinite(preco50)
          ? Math.round(preco50 * 100)
          : undefined,
        classe: `${nomeClasse} (50% ID Jovem)`,
        tipoGratuidade: "id_jovem_50",
        vagasIdJovem: vagas50,
        poltronasLivres,
        origem: `${origem} - ${origemUF}`,
        destino: `${destino} - ${destinoUF}`,
        data: reportedDate(t.departure_at, dataIso, origem + "::" + origemUF),
        linkCompra: siteUrl,
      });
    }
  }

  return resultados;
}

export async function scrapeEmbarca(
  origem: string,
  origemUF: string,
  destino: string,
  destinoUF: string,
  dataIso: string,
  idJovem = false,
): Promise<ScraperResult> {
  const origemSlug = montarSlugEmbarca(origem, origemUF);
  const destinoSlug = montarSlugEmbarca(destino, destinoUF);
  const siteUrl = `https://www.embarca.ai/passagem-de-onibus/${origemSlug}/${destinoSlug}?departure_at=${dataIso}&round_trip=`;
  const apiUrl = `https://www.embarca.ai/api/trips?origin=${encodeURIComponent(origemSlug)}&destination=${encodeURIComponent(destinoSlug)}&date=${encodeURIComponent(dataIso)}`;

  try {
    // API JSON publica usada pela propria pagina de busca (/api/trips).
    // Slug desconhecido responde 200 com { trips: [] } (sem 404).
    const apiResponse = await monitoredFetch(apiUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Accept: "application/json, text/plain, */*",
        Referer: siteUrl,
        "Accept-Language": "pt-BR,pt;q=0.9",
      },
      timeoutMs: 9000,
    });
    if (!apiResponse.ok) throw new Error(`HTTP_${apiResponse.status}`);
    const json: any = await apiResponse.json();
    const rawTrips: unknown = Array.isArray(json) ? json : json?.trips;
    if (!Array.isArray(rawTrips)) throw new Error("PROVIDER_INVALID_RESPONSE");
    const trips = rawTrips.map(normalizarTripEmbarca);

    const { rows, rejected } = parseRows(trips, embarcaTrip);
    const resultados = processarTripsEmbarca(
      rows,
      origem,
      origemUF,
      destino,
      destinoUF,
      dataIso,
      siteUrl,
      idJovem,
    );

    const disponivel = resultados.length > 0;
    const vagasIdJovem =
      idJovem && disponivel
        ? resultados.reduce((acc, item) => acc + (item.vagasIdJovem || 0), 0)
        : 0;
    const detalhes = disponivel
      ? `${resultados.length} viagem(ns) encontrada(s) na Embarca.ai`
      : idJovem
        ? "Nenhuma vaga de ID Jovem confirmada na Embarca.ai para esta data."
        : "Nenhum horário encontrado na Embarca.ai para esta data.";

    return {
      coverage: {
        candidates: trips.length,
        checked: trips.length,
        unconfirmed: rejected,
        partial: rejected > 0,
      },
      disponivel,
      vagasIdJovem,
      detalhes,
      siteUrl,
      empresa: "Embarca.ai",
      provedor: "Embarca",
      dataConsultada: dataIso,
      resultados,
    };
  } catch (err: any) {
    return {
      disponivel: false,
      vagasIdJovem: 0,
      detalhes: "Não foi possível concluir a consulta à Embarca.ai.",
      siteUrl,
      empresa: "Embarca.ai",
      provedor: "Embarca",
      dataConsultada: dataIso,
      resultados: [],
      error: diagnosticCode(err),
    };
  }
}

export const consultarEmbarca = scrapeEmbarca;
