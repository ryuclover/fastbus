import { resolverSlugClickBus } from "./client";

export type ClickBusRouteReference = {
  /** Lowest price listed for the route, in BRL cents. Not tied to a date. */
  lowPriceMinor: number;
  offers: number | null;
  duration: string | null;
  url: string;
};

/**
 * Reads the schema.org Product block of ClickBus's public route page
 * (/onibus/<origin>/<destination>). It is the page the site publishes for
 * search engines: it has no dates, times or per-trip prices, only a reference.
 */
export function parseRouteReference(
  html: string,
  url: string,
): ClickBusRouteReference | null {
  for (const match of html.matchAll(
    /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
  )) {
    let data: unknown;
    try {
      data = JSON.parse(match[1]);
    } catch {
      continue;
    }
    const product = data as {
      "@type"?: string;
      description?: string;
      offers?: {
        lowPrice?: unknown;
        priceCurrency?: unknown;
        offerCount?: unknown;
      };
    };
    if (product?.["@type"] !== "Product" || !product.offers) continue;
    const price = Number(product.offers.lowPrice);
    if (
      product.offers.priceCurrency !== "BRL" ||
      !Number.isFinite(price) ||
      price <= 0 ||
      price > 10000
    )
      continue;
    const count = Number(product.offers.offerCount);
    const duration = /Duração média de ([^.]+)\./.exec(
      product.description || "",
    )?.[1];
    return {
      lowPriceMinor: Math.round(price * 100),
      offers: Number.isInteger(count) && count >= 0 ? count : null,
      duration: duration?.slice(0, 20) ?? null,
      url,
    };
  }
  return null;
}

/** One polite request; any failure simply means "no reference". */
export async function fetchRouteReference(
  origem: string,
  origemUF: string,
  destino: string,
  destinoUF: string,
): Promise<ClickBusRouteReference | null> {
  try {
    const [from, to] = await Promise.all([
      resolverSlugClickBus(origem, origemUF),
      resolverSlugClickBus(destino, destinoUF),
    ]);
    if (!/^[a-z0-9-]+$/.test(from) || !/^[a-z0-9-]+$/.test(to)) return null;
    const url = `https://www.clickbus.com.br/onibus/${from}/${to}`;
    const response = await fetch(url, {
      headers: {
        Accept: "text/html",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(10_000),
      redirect: "manual",
    });
    if (!response.ok) return null;
    return parseRouteReference(
      (await response.text()).slice(0, 2_000_000),
      url,
    );
  } catch {
    return null;
  }
}
