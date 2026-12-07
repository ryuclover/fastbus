import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseBuserHtml, seatKey } from "../src/lib/scrapers/buser/parser";
import { parseAguiaHtml } from "../src/lib/scrapers/aguiabranca/parser";
import { scrapeAguiaBranca } from "../src/lib/scrapers/aguiabranca/client";
import { scrapeBuser } from "../src/lib/scrapers/buser/client";
import { validateProviderResult } from "../src/lib/scrapers/shared/result-contract";

const fixture = (name: string) =>
  readFileSync(join(__dirname, "fixtures", name), "utf8");

const buserCtx = {
  date: "2026-12-20",
  origem: "Rio de Janeiro",
  origemUF: "RJ",
  destino: "Sao Paulo",
  destinoUF: "SP",
  url: "https://www.buser.com.br/onibus/rio-de-janeiro-rj/sao-paulo-sp?ida=2026-12-20",
};
const aguiaCtx = {
  dataIso: "2026-12-20",
  origem: "Rio de Janeiro",
  origemUF: "RJ",
  destino: "Sao Paulo",
  destinoUF: "SP",
  url: "https://www.aguiabranca.com.br/onibus/rio-de-janeiro-rj/sao-paulo-sp",
};

async function withFetch<T>(
  body: string,
  status: number,
  fn: () => Promise<T>,
) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(body, { status });
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

test("Buser extracts real operator, terminals, class, instants and skips other-day cards and flights", () => {
  const parsed = parseBuserHtml(fixture("buser-rjsp.html"), buserCtx);
  assert.equal(parsed.outcome, "trips");
  // 4 cards: 3 on 20/12 and one departing 21/12 (neighbour day, not this date).
  assert.equal(parsed.resultados.length, 3);
  assert.equal(parsed.skipped, 1);
  const [leito, individual, convencional] = parsed.resultados;
  assert.equal(leito.empresa, "ES Turismo");
  assert.equal(leito.classe, "Leito");
  assert.equal(leito.valorNumerico, 191.9);
  assert.equal(leito.horario, "23:16");
  assert.equal(leito.chegada, "06:36");
  assert.equal(leito.arrivalDate, "2026-12-21");
  assert.equal(leito.duracao, "7h20min");
  assert.equal(leito.data, "2026-12-20");
  assert.match(leito.originStop?.terminal ?? "", /Fleming Park/);
  assert.match(leito.destinationStop?.terminal ?? "", /Eldorado/);
  assert.equal(leito.departureAt, Date.parse("2026-12-20T23:16:00-03:00"));
  assert.equal(leito.arrivalAt, Date.parse("2026-12-21T06:36:00-03:00"));
  assert.equal(individual.classe, "Leito Individual");
  assert.equal(individual.poltronasLivres, 5);
  assert.equal(individual.valorNumerico, 255.9);
  assert.equal(convencional.empresa, "Viação Rio Doce");
  assert.equal(convencional.valorNumerico, 158.89);
  assert.ok(parsed.resultados.every((item) => item.empresa !== "Buser"));
  assert.equal(parsed.enriched, 3);
});

test("Buser keeps the generic operator when the payload is missing, and never invents cents", () => {
  const html = fixture("buser-rjsp.html").replace(
    /<script type="application\/json"[\s\S]*<\/script>/,
    "",
  );
  const parsed = parseBuserHtml(html, buserCtx);
  assert.equal(parsed.resultados.length, 3);
  assert.ok(parsed.resultados.every((item) => item.empresa === "Buser"));
  assert.ok(parsed.resultados.every((item) => item.departureAt === undefined));
  assert.equal(seatKey("Cama Individual"), seatKey("leito cama individual"));
  assert.equal(seatKey("Semi-leito"), seatKey("semi leito"));
});

test("Buser separates 'no departures' from a layout change", () => {
  assert.equal(
    parseBuserHtml(fixture("buser-empty.html"), buserCtx).outcome,
    "empty",
  );
  const changed = parseBuserHtml(
    "<html><body><main>novo layout</main></body></html>",
    buserCtx,
  );
  assert.equal(changed.outcome, "layout_changed");
  const noPrice = parseBuserHtml(
    '<div class="grupo grupo-novo-card"><p class="ird-hora">10:00</p></div>',
    buserCtx,
  );
  assert.equal(noPrice.outcome, "layout_changed");
});

test("Buser results survive the shared result contract with exact departure instants", () => {
  const parsed = parseBuserHtml(fixture("buser-rjsp.html"), buserCtx);
  const validated = validateProviderResult(
    {
      disponivel: true,
      vagasIdJovem: 0,
      detalhes: "ok",
      siteUrl: buserCtx.url,
      provedor: "Buser",
      dataConsultada: "2026-12-20",
      resultados: parsed.resultados,
    },
    "Buser",
    "2026-12-20",
    Date.UTC(2026, 11, 5),
    { origin: "Rio de Janeiro::RJ", destination: "Sao Paulo::SP" },
  );
  assert.equal(validated.resultados.length, 3);
  assert.equal(validated.resultados[0].priceMinor, 19190);
  assert.equal(validated.outcome, "offers");
});

test("Buser client classifies 404 as no coverage and an empty page as empty without a browser", async () => {
  const notFound = await withFetch("Página não encontrada", 404, () =>
    scrapeBuser("Cidadezinha", "XX", "Sao Paulo", "SP", "2026-12-20"),
  );
  assert.equal(notFound.error, "COVERAGE_NOT_IMPLEMENTED");
  const started = Date.now();
  const empty = await withFetch(fixture("buser-empty.html"), 200, () =>
    scrapeBuser("Rio de Janeiro", "RJ", "Tiradentes", "MG", "2026-12-20"),
  );
  assert.equal(empty.error, undefined);
  assert.equal(empty.disponivel, false);
  assert.equal(empty.resultados.length, 0);
  assert.ok(Date.now() - started < 3000, "must not start a browser");
  const blocked = await withFetch("", 429, () =>
    scrapeBuser("Rio de Janeiro", "RJ", "Sao Paulo", "SP", "2026-12-20"),
  );
  assert.equal(blocked.error, "PROVIDER_BLOCKED");
});

test("Águia Branca parses structured blocks once per trip, hides sold-out trips and keeps exact instants", () => {
  const parsed = parseAguiaHtml(fixture("aguiabranca-rjsp.html"), aguiaCtx);
  assert.equal(parsed.outcome, "trips");
  assert.equal(parsed.resultados.length, 2);
  assert.equal(parsed.soldOut, 1);
  assert.equal(parsed.rejected, 0);
  const [first, second] = parsed.resultados;
  assert.equal(first.valorNumerico, 239.91);
  assert.equal(first.classe, "DD LEITO INDIVIDUAL");
  assert.equal(first.horario, "00:05");
  assert.equal(first.chegada, "06:35");
  assert.equal(first.duracao, "6h 30min");
  assert.equal(first.poltronasLivres, 11);
  assert.equal(first.providerTripId, "4167");
  assert.equal(first.departureAt, Date.parse("2026-12-20T00:05:00-03:00"));
  assert.equal(first.empresa, "Águia Branca");
  assert.ok(second.poltronasLivres! > 0);
  assert.ok(
    parsed.resultados.every((item) => !/\s{2,}/.test(item.classe ?? "")),
  );
});

test("Águia Branca distinguishes empty, unknown route and layout change", () => {
  assert.equal(
    parseAguiaHtml(fixture("aguiabranca-empty.html"), aguiaCtx).outcome,
    "empty",
  );
  assert.equal(
    parseAguiaHtml(fixture("aguiabranca-unknown.html"), aguiaCtx).outcome,
    "unknown_route",
  );
  assert.equal(
    parseAguiaHtml("<html><body>redesign</body></html>", aguiaCtx).outcome,
    "layout_changed",
  );
  // Cards present but the priced fields moved: layout change, not "no trips".
  const moved = parseAguiaHtml(
    '<main><div class="y_fareResultTravelOption"><span class="saida">20/12/2026 08:00</span></div></main>',
    aguiaCtx,
  );
  assert.equal(moved.outcome, "layout_changed");
  assert.equal(
    parseAguiaHtml("<html>Access Denied</html>", aguiaCtx).outcome,
    "blocked",
  );
});

test("Águia Branca client maps outcomes to provider error codes", async () => {
  const run = (body: string, status = 200) =>
    withFetch(body, status, () =>
      scrapeAguiaBranca(
        "Rio de Janeiro",
        "RJ",
        "Sao Paulo",
        "SP",
        "2026-12-20",
      ),
    );
  const ok = await run(fixture("aguiabranca-rjsp.html"));
  assert.equal(ok.disponivel, true);
  assert.equal(ok.resultados.length, 2);
  assert.equal(ok.coverage?.partial, false);
  const empty = await run(fixture("aguiabranca-empty.html"));
  assert.equal(empty.error, undefined);
  assert.equal(empty.disponivel, false);
  assert.equal(
    (await run(fixture("aguiabranca-unknown.html"))).error,
    "COVERAGE_NOT_IMPLEMENTED",
  );
  assert.equal(
    (await run("<html>novo</html>")).error,
    "PROVIDER_INVALID_RESPONSE",
  );
  assert.equal((await run("", 403)).error, "PROVIDER_BLOCKED");
  assert.equal((await run("", 500)).error, "QUERY_FAILED");
  // Unknown city slug: bare "Erro 500" page means the route is not operated.
  assert.equal(
    (await run("<html><title>Erro 500</title><h1>Erro 500</h1></html>", 500))
      .error,
    "COVERAGE_NOT_IMPLEMENTED",
  );
});
