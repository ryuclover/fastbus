import { test } from "node:test";
import assert from "node:assert/strict";
import { ClickBusSession } from "../src/lib/scrapers/clickbus/client";
import {
  parseClickBusQuotas,
  parseClickBusQuotasHtml,
} from "../src/lib/scrapers/clickbus/benefits";

const quota = {
  youngIdFullPrice: { amount: 2, price: 0 },
  youngIdPartialPrice: { amount: 1, price: 55.5 },
};
function fixtureTrip(discounts: unknown, id = "yes", online = true) {
  const raw = discounts as Record<string, unknown>;
  const typed = Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [
      key,
      key.startsWith("youngId")
        ? {
            type: "YOUNG_ID",
            young: true,
            percentage: key === "youngIdFullPrice" ? 100 : 50,
            ...(value as object),
          }
        : value,
    ]),
  );
  return { uuid: id, travelCompany: { hasGratuity: online }, discounts: typed };
}
function page(discounts: unknown, id = "yes", online = true) {
  return `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { trips: [fixtureTrip(discounts, id, online)] } } })}</script>`;
}
function rsc(discounts: unknown, id = "yes") {
  const data = `1:${JSON.stringify({ trips: [{ ...fixtureTrip(discounts, id), label: 'Terminal "Central" {A}' }] })}\n`;
  return `<script>self.__next_f.push(${JSON.stringify([1, data])})</script>`;
}
test("ClickBus reads explicit youth quotas from both Next JSON and escaped RSC without corrupting strings", () => {
  assert.deepEqual(parseClickBusQuotasHtml(page(quota)), {
    vagas100: 2,
    vagas50: 1,
    preco100: 0,
    preco50: 55.5,
  });
  assert.deepEqual(
    parseClickBusQuotasHtml(rsc(quota)),
    parseClickBusQuotas(quota),
  );
});
test("ClickBus rejects conflicting snapshots, truncated JSON and unrelated senior discounts", () => {
  assert.equal(
    parseClickBusQuotasHtml(
      page(quota) + page({ youngIdFullPrice: { amount: 0, price: 0 } }),
    ),
    null,
  );
  assert.equal(
    parseClickBusQuotasHtml('<script>{"discounts":{"youngIdFullPrice":'),
    null,
  );
  assert.equal(
    parseClickBusQuotasHtml(page({ seniorFullPrice: { amount: 2, price: 0 } })),
    null,
  );
  assert.equal(
    parseClickBusQuotas({ youngIdFullPrice: { amount: -1, price: 0 } }),
    null,
  );
  assert.equal(
    parseClickBusQuotas({ youngIdFullPrice: { amount: 1.5, price: 0 } }),
    null,
  );
});
test("ClickBus absent or invalid prices never become a free ticket", () => {
  for (const value of [
    undefined,
    null,
    "",
    true,
    -1,
    "NaN",
    "Infinity",
    "1.234",
  ]) {
    assert.equal(
      parseClickBusQuotas({ youngIdFullPrice: { amount: 2, price: value } })
        ?.preco100,
      undefined,
    );
  }
  assert.equal(
    parseClickBusQuotas({ youngIdFullPrice: { amount: "2", price: "10,13" } })
      ?.preco100,
    10.13,
  );
});

test("ClickBus is guidance only: no request is made and the official route link is returned", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error("must not be called");
  };
  try {
    const result = await new ClickBusSession().buscarData(
      "Rio de Janeiro",
      "RJ",
      "Sao Paulo",
      "SP",
      "2026-12-20",
      true,
    );
    assert.equal(calls, 0);
    assert.equal(result.outcome, "manual");
    assert.equal(result.disponivel, false);
    assert.deepEqual(result.resultados, []);
    assert.equal(
      result.siteUrl,
      "https://www.clickbus.com.br/onibus/rio-de-janeiro-rj-todos/sao-paulo-sp-todos?departureDate=2026-12-20&gratuity=true",
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("ClickBus route page yields a reference price without inventing trips", async () => {
  const { readFileSync } = await import("node:fs");
  const { parseRouteReference } =
    await import("../src/lib/scrapers/clickbus/route-reference");
  const html = readFileSync(
    "tests/fixtures/clickbus-route-product.html",
    "utf8",
  );
  const reference = parseRouteReference(
    html,
    "https://www.clickbus.com.br/onibus/a/b",
  );
  assert.ok(reference);
  assert.ok(reference.lowPriceMinor > 0 && reference.lowPriceMinor < 1_000_000);
  assert.ok(reference.duration);
  assert.equal(parseRouteReference("<html></html>", "https://x"), null);
  assert.equal(
    parseRouteReference(
      '<script type="application/ld+json">{"@type":"Product","offers":{"lowPrice":"-3","priceCurrency":"BRL"}}</script>',
      "https://x",
    ),
    null,
  );
});

test("through the provider contract ClickBus is reported as guidance only, never as empty", async () => {
  const { adaptadoresProvedores } =
    await import("../src/lib/services/provedores");
  const result = await adaptadoresProvedores.ClickBus.consultar({
    origem: "Rio de Janeiro",
    origemUF: "RJ",
    destino: "Sao Paulo",
    destinoUF: "SP",
    dataIso: "2026-12-20",
    idJovem: false,
  });
  assert.equal(result.outcome, "manual");
  assert.equal(result.error, "MANUAL_ONLY");
});

test("Mobifácil is guidance only by default: no request, official link", async () => {
  const { scrapeMobifacil } =
    await import("../src/lib/scrapers/mobifacil/client");
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error("must not be called");
  };
  try {
    const result = await scrapeMobifacil(
      "Sao Paulo",
      "SP",
      "Curitiba",
      "PR",
      "2026-12-20",
    );
    assert.equal(calls, 0);
    assert.equal(result.outcome, "manual");
    assert.equal(result.error, "MANUAL_ONLY");
    assert.match(result.siteUrl, /sao-paulo-todos-sp\/curitiba-pr\?date=/);
  } finally {
    globalThis.fetch = original;
  }
});
