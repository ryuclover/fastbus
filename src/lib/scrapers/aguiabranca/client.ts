import { ScraperResult } from "../shared/types";
import { parseAguiaHtml } from "./parser";
import { fetchWithRetry } from "../../http-client";
import { blockMonitoringRequests } from "../../monitoring/providers/request-budget";

function normalizarSlugAguia(cidade: string, uf: string): string {
  const nomeLimpo = (cidade || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
  const ufLimpa = (uf || "").toLowerCase().trim();
  return `${nomeLimpo}-${ufLimpa}`;
}

function formatarDataBr(dataIso: string): string {
  const [ano, mes, dia] = dataIso.split("-");
  return `${dia}-${mes}-${ano}`;
}

export async function scrapeAguiaBranca(
  origem: string,
  origemUF: string,
  destino: string,
  destinoUF: string,
  dataIso: string,
  idJovem = false,
): Promise<ScraperResult> {
  const origemSlug = normalizarSlugAguia(origem, origemUF);
  const destinoSlug = normalizarSlugAguia(destino, destinoUF);
  const dataBr = formatarDataBr(dataIso);

  const queryParams = new URLSearchParams({
    Ida: dataBr,
    adulto: "1",
  });
  if (idJovem) {
    queryParams.set("freeTicketType", "5"); // 5 = JOVEM CARENTE 100%
  }

  const searchUrl = `https://www.aguiabranca.com.br/onibus/${origemSlug}/${destinoSlug}?${queryParams.toString()}`;
  const siteUrl = idJovem
    ? "https://www.aguiabranca.com.br/gratuidade"
    : searchUrl;

  // The existing HTML parser only assumed two free seats from the selected filter.
  // Do not generate an automatic opportunity until the actual quota can be verified.
  if (idJovem)
    return {
      disponivel: false,
      vagasIdJovem: 0,
      detalhes: "Cota ID Jovem não confirmada automaticamente nesta fonte.",
      siteUrl,
      provedor: "AguiaBranca",
      dataConsultada: dataIso,
      resultados: [],
      error: "ID_JOVEM_UNCONFIRMED",
    };

  try {
    const response = await fetchWithRetry(
      searchUrl,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
          "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
          "Upgrade-Insecure-Requests": "1",
        },
        timeoutMs: 8500,
        // An unknown city slug answers a bare "Erro 500" page; that is missing
        // coverage and must not pause the whole source.
        passthroughStatuses: [500],
      },
      1,
    );

    if (response.status === 404) {
      return semCobertura(siteUrl, dataIso);
    }
    if (response.status === 500) {
      const body = await response.text().catch(() => "");
      if (body.length < 50_000 && /Erro 500/i.test(body))
        return semCobertura(siteUrl, dataIso);
      throw new Error("HTTP_500");
    }
    if ([401, 403, 429].includes(response.status))
      throw new Error("PROVIDER_BLOCKED");
    if (!response.ok) {
      throw new Error(`HTTP_${response.status}`);
    }

    const parsed = parseAguiaHtml(await response.text(), {
      dataIso,
      origem,
      origemUF,
      destino,
      destinoUF,
      url: searchUrl,
    });

    if (parsed.outcome === "unknown_route") {
      // The site answers 200 with an empty "Ônibus de  para " page for cities it does not serve.
      return semCobertura(siteUrl, dataIso);
    }
    if (parsed.outcome === "blocked") {
      blockMonitoringRequests();
      throw new Error("PROVIDER_BLOCKED");
    }
    if (parsed.outcome === "layout_changed") {
      console.warn("[AguiaBranca] Layout não reconhecido:", parsed.detalhes);
      return {
        disponivel: false,
        vagasIdJovem: 0,
        detalhes: parsed.detalhes ?? "Resposta inesperada da Águia Branca.",
        siteUrl,
        empresa: "Águia Branca",
        provedor: "AguiaBranca",
        dataConsultada: dataIso,
        resultados: [],
        error: "PROVIDER_INVALID_RESPONSE",
      };
    }

    const { resultados } = parsed;
    const disponivel = resultados.length > 0;
    const checked = parsed.candidates - parsed.duplicates;
    const partial = parsed.rejected > 0;
    return {
      coverage: {
        candidates: checked,
        checked,
        unconfirmed: parsed.rejected,
        partial,
        unsupportedConnections: parsed.connections || undefined,
      },
      disponivel,
      vagasIdJovem: 0,
      detalhes: disponivel
        ? `${resultados.length} viagem(ns) encontrada(s) na Águia Branca${parsed.soldOut ? ` (${parsed.soldOut} esgotada(s) ocultada(s))` : ""}`
        : parsed.soldOut
          ? "Todas as viagens da Águia Branca para esta data estão esgotadas."
          : "Nenhum horário da Águia Branca para esta data.",
      siteUrl,
      empresa: "Águia Branca",
      provedor: "AguiaBranca",
      dataConsultada: dataIso,
      resultados,
    };
  } catch (err: any) {
    const message = String(err?.message || "");
    const isAborted =
      err?.name === "AbortError" ||
      err?.name === "TimeoutError" ||
      message.includes("aborted") ||
      message.includes("timeout");
    const code =
      message === "PROVIDER_BLOCKED" || message === "PROVIDER_REQUEST_BUDGET"
        ? "PROVIDER_BLOCKED"
        : isAborted
          ? "PROVIDER_TIMEOUT"
          : message === "PROVIDER_INVALID_RESPONSE"
            ? message
            : "QUERY_FAILED";
    return {
      disponivel: false,
      vagasIdJovem: 0,
      detalhes:
        code === "PROVIDER_TIMEOUT"
          ? "Consulta da Águia Branca atingiu o tempo limite. Tente diretamente pelo site oficial."
          : code === "PROVIDER_BLOCKED"
            ? "A Águia Branca bloqueou ou limitou a consulta automática."
            : `Consulta indisponível para Águia Branca: ${message || "Sem resposta"}`,
      siteUrl,
      empresa: "Águia Branca",
      provedor: "AguiaBranca",
      dataConsultada: dataIso,
      resultados: [],
      error: code,
    };
  }
}

function semCobertura(siteUrl: string, dataIso: string): ScraperResult {
  return {
    disponivel: false,
    vagasIdJovem: 0,
    detalhes: "Rota não operada diretamente pela Águia Branca",
    siteUrl,
    empresa: "Águia Branca",
    provedor: "AguiaBranca",
    dataConsultada: dataIso,
    resultados: [],
    error: "COVERAGE_NOT_IMPLEMENTED",
  };
}

export const consultarAguiaBranca = scrapeAguiaBranca;
