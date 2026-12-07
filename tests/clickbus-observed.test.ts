import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parseClickBusTripPage,
  parseClickBusQuotas,
} from "../src/lib/scrapers/clickbus/benefits";
import { converterTripsClickBus } from "../src/lib/scrapers/clickbus/client";

for (const name of [
  "2026-11-18-online",
  "2026-11-18-manual",
  "2026-11-19-exhausted",
  "2026-11-20-manual",
]) {
  test(`observed ClickBus page agrees with the visible benefit flow: ${name}`, async () => {
    const fixture = JSON.parse(
      readFileSync(
        new URL(`./fixtures/clickbus/${name}.json`, import.meta.url),
        "utf8",
      ),
    );
    assert.equal(fixture.date, name.slice(0, 10));
    const data = `1:${JSON.stringify({ children: ["$", "component", null, { trips: [fixture.pageTrip] }] })}\n`;
    const html = `<script>self.__next_f.push(${JSON.stringify([1, data])})</script>`;
    const parsed = parseClickBusTripPage(html, fixture.tripId);
    if (fixture.expectedUi) {
      assert.equal(parsed?.vagas100, fixture.expectedUi.full);
      assert.equal(parsed?.vagas50, fixture.expectedUi.partial);
    } else assert.equal(parsed, null);
    assert.equal(parseClickBusTripPage(html, "wrong-trip"), null);
    const result = await converterTripsClickBus(
      [fixture.searchTrip],
      "Rio de Janeiro",
      "RJ",
      "Sao Paulo",
      "SP",
      fixture.date,
      "https://www.clickbus.com.br/",
      true,
      async () => parsed,
    );
    assert.equal(result.resultados.length, fixture.expectedUi?.full ? 2 : 0);
  });
}

test("available seats override nominal quota; explicit unknown availability cannot fall back to amount", () => {
  assert.equal(
    parseClickBusQuotas({
      youngIdFullPrice: { amount: 2, availableSeats: 0, price: 0 },
    })?.vagas100,
    0,
  );
  assert.equal(
    parseClickBusQuotas({
      youngIdFullPrice: { amount: 2, availableSeats: null, price: 0 },
    }),
    null,
  );
});

test("a 50% ID Jovem quota priced at zero is a placeholder, not a seat that can be bought", async () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL("./fixtures/clickbus/2026-11-18-online.json", import.meta.url),
      "utf8",
    ),
  );
  const run = (quotas: {
    vagas100: number;
    vagas50: number;
    preco100?: number;
    preco50?: number;
  }) =>
    converterTripsClickBus(
      [fixture.searchTrip],
      "Rio de Janeiro",
      "RJ",
      "Sao Paulo",
      "SP",
      fixture.date,
      "https://www.clickbus.com.br/",
      true,
      async () => quotas,
    );
  const placeholder = await run({
    vagas100: 0,
    vagas50: 2,
    preco100: 0,
    preco50: 0,
  });
  assert.equal(placeholder.resultados.length, 0);
  assert.ok(placeholder.unconfirmed > 0);
  const real = await run({
    vagas100: 1,
    vagas50: 2,
    preco100: 0,
    preco50: 67.72,
  });
  assert.deepEqual(
    real.resultados.map((item) => [item.tipoGratuidade, item.valorNumerico]),
    [
      ["id_jovem_100", 0],
      ["id_jovem_50", 67.72],
    ],
  );
});
