import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSearchQuery,
  expandDates,
  parseSearchQuery,
  type SearchState,
} from "../src/lib/client/search-link";
import { providerIds } from "../src/types/providers";

test("expandDates covers +N, ±N and custom ranges, dropping past days", () => {
  assert.deepEqual(expandDates("2026-12-10", "0", "", "2026-12-01").dates, [
    "2026-12-10",
  ]);
  assert.deepEqual(expandDates("2026-12-10", "+2", "", "2026-12-01").dates, [
    "2026-12-10",
    "2026-12-11",
    "2026-12-12",
  ]);
  assert.deepEqual(expandDates("2026-12-10", "±1", "", "2026-12-01").dates, [
    "2026-12-09",
    "2026-12-10",
    "2026-12-11",
  ]);
  // ±3 right after today never asks for a day that has passed.
  assert.deepEqual(expandDates("2026-12-02", "±3", "", "2026-12-01").dates, [
    "2026-12-01",
    "2026-12-02",
    "2026-12-03",
    "2026-12-04",
    "2026-12-05",
  ]);
  assert.equal(
    expandDates("2026-12-10", "custom", "2026-12-16", "2026-12-01").dates
      .length,
    7,
  );
  assert.ok(
    expandDates("2026-12-10", "custom", "2026-12-17", "2026-12-01").error,
  );
  assert.ok(
    expandDates("2026-12-10", "custom", "2026-12-09", "2026-12-01").error,
  );
  assert.ok(expandDates("2026-11-30", "0", "", "2026-12-01").error);
  assert.ok(expandDates("2026-02-30", "0", "", "2026-01-01").error);
});

test("a search survives a round trip through its shareable link", () => {
  const state: SearchState = {
    origin: "Rio de Janeiro::RJ",
    destination: "Sao Paulo::SP",
    date: "2026-12-20",
    mode: "custom",
    endDate: "2026-12-24",
    benefit: "id50",
    providers: ["Buser", "Guanabara"],
  };
  const query = buildSearchQuery(state);
  assert.match(query, /de=rio-de-janeiro-rj&para=sao-paulo-sp&data=2026-12-20/);
  const parsed = parseSearchQuery(new URLSearchParams(query), "2026-12-01");
  assert.ok(parsed?.runnable);
  assert.deepEqual(
    { ...parsed, runnable: undefined },
    { ...state, runnable: undefined },
  );
});

test("simple links stay short and invalid parts are ignored, never trusted", () => {
  const all: SearchState = {
    origin: "Curitiba::PR",
    destination: "Sao Paulo::SP",
    date: "2026-12-20",
    mode: "0",
    endDate: "",
    benefit: "any",
    providers: [...providerIds],
  };
  assert.equal(
    buildSearchQuery(all),
    "de=curitiba-pr&para=sao-paulo-sp&data=2026-12-20",
  );
  const bad = parseSearchQuery(
    new URLSearchParams(
      "de=curitiba-pr&para=atlantida&data=2020-01-01&dias=zzz&tipo=hack&fontes=x,buser,buser",
    ),
    "2026-12-01",
  );
  assert.equal(bad?.runnable, false);
  assert.equal(bad?.origin, "Curitiba::PR");
  assert.equal(bad?.destination, undefined);
  assert.equal(bad?.date, undefined);
  assert.equal(bad?.benefit, undefined);
  assert.deepEqual(bad?.providers, ["Buser"]);
  assert.equal(parseSearchQuery(new URLSearchParams(""), "2026-12-01"), null);
});
