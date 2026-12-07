import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveExactSlug } from "../src/lib/scrapers/shared/location";
import { scrapeMobifacilAoVivo as scrapeMobifacil } from "../src/lib/scrapers/mobifacil/client";
import {
  canonicalCity,
  cityMatches,
  reportedDate,
  routeSlugParts,
} from "../src/lib/scrapers/shared/location";
import { converterTripsClickBus } from "../src/lib/scrapers/clickbus/client";
import { matches } from "../src/lib/monitoring/alerts/matching";
import { monitorSchema, today } from "../src/lib/monitoring/alerts/schema";

test("known cities, accented aliases and legacy slugs keep their city and state", () => {
  assert.equal(canonicalCity(" Niterói ", "rj").nome, "Niteroi");
  assert.equal(cityMatches("Nova Cidade", "Cidade", "SP"), false);
  assert.equal(cityMatches("Cidade - RJ", "Cidade", "SP"), false);
  assert.deepEqual(routeSlugParts("curitiba-pr"), {
    city: "curitiba",
    uf: "PR",
  });
  assert.deepEqual(routeSlugParts("sao_paulo-sp-todos"), {
    city: "sao paulo",
    uf: "SP",
  });
  assert.throws(() => routeSlugParts("curitiba"), /LOCATION_NOT_FOUND/);
  assert.equal(
    reportedDate("2030-12-02T01:00:00Z", "2030-12-01", "São Paulo::SP"),
    "2030-12-01",
  );
});

test("an unverified connection cannot use the first leg's quota and a longer city name cannot match", async () => {
  const first = {
    departure: { city: "Cidade", state: "SP" },
    arrival: { city: "Intermediária", state: "MG" },
    tripId: "leg-1",
  };
  const second = {
    departure: { city: "Intermediária", state: "MG" },
    arrival: { city: "Destino", state: "RJ" },
  };
  const raw = [
    { uuid: "connection", parts: [first, second] },
    {
      uuid: "substring",
      price: 9,
      parts: [
        {
          ...first,
          departure: { city: "Nova Cidade", state: "SP" },
          arrival: second.arrival,
        },
      ],
    },
  ];
  let calls = 0;
  for (const benefit of [true, false]) {
    const result = await converterTripsClickBus(
      raw,
      "Cidade",
      "SP",
      "Destino",
      "RJ",
      today(),
      "https://www.clickbus.com.br/",
      benefit,
      async () => {
        calls++;
        return null;
      },
    );
    assert.deepEqual(result.resultados, []);
    assert.equal(result.coverage.unsupportedConnections, 1);
  }
  assert.equal(calls, 0);
});

test("selected terminal requires confirmed exact boarding and alighting names", () => {
  const config = monitorSchema.parse({
    origin: "Sao Paulo::SP",
    destination: "Rio de Janeiro::RJ",
    startDate: today(),
    endDate: today(),
    maxPrice: 100,
    intervalMinutes: 1440,
    benefit: "any",
    providers: ["ClickBus"],
    originTerminal: "Tietê",
    destinationTerminal: "Novo Rio",
  });
  const item = {
    empresa: "Via",
    valorNumerico: 10,
    originStop: { city: "São Paulo", id: "1", terminal: "Tiete" },
    destinationStop: { city: "Rio de Janeiro", id: "2", terminal: "Novo Rio" },
  };
  assert.ok(matches(item, config));
  assert.equal(matches({ ...item, destinationStop: undefined }, config), false);
  assert.equal(
    matches(
      { ...item, originStop: { ...item.originStop, terminal: "Tietê Norte" } },
      config,
    ),
    false,
  );
  assert.ok(
    matches(
      { ...item, originStop: undefined },
      { ...config, originTerminal: undefined },
    ),
  );
});

test("locality resolution rejects homonyms, substrings and ambiguous terminal scope", () => {
  assert.equal(
    resolveExactSlug(
      [{ slug: "cidade-rj" }, { slug: "cidade-sp" }],
      "cidade-sp",
    ),
    "cidade-sp",
  );
  assert.equal(
    resolveExactSlug([{ slug: "cidade-sp-todos" }], "cidade-sp"),
    "cidade-sp-todos",
  );
  assert.throws(
    () => resolveExactSlug([{ slug: "nova-cidade-sp" }], "cidade-sp"),
    /LOCATION_NOT_FOUND/,
  );
  assert.throws(
    () =>
      resolveExactSlug(
        [{ slug: "cidade-sp" }, { slug: "cidade-sp-todos" }],
        "cidade-sp",
      ),
    /LOCATION_AMBIGUOUS/,
  );
  assert.throws(
    () => resolveExactSlug(null, "cidade-sp"),
    /PROVIDER_INVALID_RESPONSE/,
  );
});
test("Mobifacil does not use an unrelated suggested locality", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => {
      calls++;
      return Response.json({
        origins: [{ slug: "outra-cidade-sp", uf: "SP" }],
      });
    };
    const result = await scrapeMobifacil(
      "Cidade Teste",
      "SP",
      "Rio de Janeiro",
      "RJ",
      "2026-12-01",
    );
    assert.equal(result.error, "COVERAGE_NOT_IMPLEMENTED");
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("locality resolution accepts the Mobifacil all-terminals slug and the expanded city list stays unique", async () => {
  assert.equal(
    resolveExactSlug(
      [
        { slug: "santos-todos-sp", uf: "SP" },
        { slug: "santos-dumont-br040", uf: "MG" },
      ],
      "santos-sp",
    ),
    "santos-todos-sp",
  );
  const { cidadesSugeridas, valorCidade } =
    await import("../src/lib/client/cidades-sugeridas");
  const values = cidadesSugeridas.map(valorCidade);
  assert.equal(new Set(values).size, values.length);
  assert.ok(cidadesSugeridas.length >= 70);
  for (const c of cidadesSugeridas) {
    assert.equal(c.nome, c.nome.normalize("NFD").replace(/[̀-ͯ]/g, ""));
    assert.match(c.uf, /^[A-Z]{2}$/);
  }
});
