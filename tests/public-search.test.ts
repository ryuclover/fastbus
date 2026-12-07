import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { resolve, sep } from "node:path";
import { NextRequest } from "next/server";
import { db, closeDatabase } from "../src/lib/server/db/db";

const root = resolve("data", `public-search-test-${randomUUID()}`);
process.env.FASTBUS_DATA_DIR = root;
process.env.FASTBUS_DATA_KEY = randomBytes(32).toString("hex");
process.env.APP_ORIGIN = "http://localhost:3000";
delete process.env.FASTBUS_CLOUD_MODE;

import {
  clientKey,
  publicSearch,
  publicSearchSchema,
} from "../src/lib/monitoring/search/public-search";
import * as health from "../src/lib/monitoring/providers/provider-health";
import * as searchRoute from "../src/app/api/public/search/route";
import * as providersRoute from "../src/app/api/public/providers/route";
import type { Query } from "../src/lib/monitoring/alerts/types";
import type { ScraperResult } from "../src/lib/scrapers/shared/types";

after(() => {
  closeDatabase();
  if (!root.startsWith(resolve("data") + sep))
    throw new Error("Unsafe cleanup");
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  for (const table of ["public_cache", "provider_health", "limits"])
    db().prepare(`DELETE FROM ${table}`).run();
});

const future = () =>
  new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
const input = (over = {}) =>
  publicSearchSchema.parse({
    origin: "Rio de Janeiro::RJ",
    destination: "Sao Paulo::SP",
    date: future(),
    provider: "Guanabara",
    ...over,
  });
const base: ScraperResult = {
  disponivel: false,
  vagasIdJovem: 0,
  detalhes: "",
  siteUrl: "https://viajeguanabara.com.br/onibus/x",
  provedor: "Guanabara",
  resultados: [],
};
const okResult = (): ScraperResult => ({
  ...base,
  disponivel: true,
  outcome: "offers",
  detalhes: "2 opções",
  resultados: [
    {
      empresa: "Sampaio",
      horario: "09:00",
      valorNumerico: 120,
      valor: "R$ 120,00",
      classe: "SEMI LEITO",
      linkCompra: "https://viajeguanabara.com.br/onibus/x",
    },
    {
      empresa: "Util",
      horario: "08:00",
      valorNumerico: 90,
      valor: "R$ 90,00",
      classe: "CONVENCIONAL",
      linkCompra: "https://viajeguanabara.com.br/onibus/x",
    },
  ],
});

test("public search validates input without needing an account", () => {
  assert.throws(() => input({ date: "2020-01-01" }), /já passou/);
  assert.throws(() => input({ origin: "Atlantis::XX" }), /cidade/);
  assert.throws(() => input({ destination: "Rio de Janeiro::RJ" }), /iguais/);
  assert.throws(() => input({ provider: "Nope" }));
  assert.throws(
    () => input({ origin: "Campinas::SP", benefit: "id100" }),
    /estados diferentes/,
  );
  assert.equal(input().benefit, "any");
});

test("public search returns cheapest first and serves repeats from cache", async () => {
  let calls = 0;
  const query: Query = async () => {
    calls++;
    return { result: okResult() };
  };
  const first = await publicSearch(input(), "c1", query);
  assert.equal(first.state, "ok");
  assert.deepEqual(
    first.trips.map((t) => t.price),
    [90, 120],
  );
  assert.equal(first.cached, false);
  const second = await publicSearch(input(), "c2", query);
  assert.equal(second.cached, true);
  assert.equal(calls, 1);
});

test("a source that does not operate the route is not reported as broken", async () => {
  const query: Query = async () => ({
    result: { ...base, error: "COVERAGE_NOT_IMPLEMENTED", outcome: "failed" },
  });
  const result = await publicSearch(input(), "c1", query);
  assert.equal(result.state, "unsupported");
});

test("a blocked source pauses without further calls and is visible in the status", async () => {
  let calls = 0;
  const blockedUntil = Date.now() + 20 * 60000;
  const query: Query = async () => {
    calls++;
    return {
      result: { ...base, error: "PROVIDER_BLOCKED", outcome: "blocked" },
      blockedUntil,
    };
  };
  await health.recordProviderOutcome(
    "Guanabara",
    { ...base, error: "PROVIDER_BLOCKED" },
    blockedUntil,
  );
  const result = await publicSearch(input(), "c1", query);
  assert.equal(result.state, "blocked");
  assert.equal(result.retryAt, blockedUntil);
  assert.equal(calls, 0);
  const status = (await health.providerStatuses()).find(
    (p) => p.id === "Guanabara",
  );
  assert.equal(status?.state, "blocked");
});

test("provider status reflects healthy, unstable and guidance-only sources", async () => {
  await health.recordProviderOutcome("Buser", okResult());
  await health.recordProviderOutcome("Embarca", {
    ...base,
    error: "COVERAGE_NOT_IMPLEMENTED",
  });
  await health.recordProviderOutcome(
    "Mobifacil",
    { ...base, outcome: "offers" },
    0,
    Date.now() - 2000,
  );
  await health.recordProviderOutcome("Mobifacil", {
    ...base,
    error: "PROVIDER_FAILED",
    outcome: "failed",
  });
  await health.recordProviderOutcome("Gontijo", { ...base, outcome: "manual" });
  const states = Object.fromEntries(
    (await health.providerStatuses()).map((p) => [p.id, p.state]),
  );
  assert.equal(states.Buser, "working");
  assert.equal(states.Embarca, "working");
  assert.equal(states.Mobifacil, "unstable");
  assert.equal(states.Gontijo, "manual");
  assert.equal(states.ClickBus, "unknown");
});

test("public routes work without a session and reject cross-site posts", async () => {
  const providers = await providersRoute.GET();
  assert.equal(providers.status, 200);
  assert.equal(
    ((await providers.json()) as { providers: unknown[] }).providers.length,
    10,
  );
  const bad = await searchRoute.POST(
    new NextRequest("http://localhost:3000/api/public/search", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://evil.example",
      },
      body: JSON.stringify({}),
    }),
  );
  assert.equal(bad.status, 403);
  const invalid = await searchRoute.POST(
    new NextRequest("http://localhost:3000/api/public/search", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
      },
      body: JSON.stringify({ origin: "x" }),
    }),
  );
  assert.equal(invalid.status, 400);
});

test("when a source fails, the last good answer is shown and labelled as stale", async () => {
  const good: Query = async () => ({ result: okResult() });
  const first = await publicSearch(input(), "c1", good);
  assert.equal(first.state, "ok");
  // Age the cached answer past its freshness window, keeping it as a fallback.
  const row = db()
    .prepare("SELECT key,payload FROM public_cache LIMIT 1")
    .get() as { key: string; payload: string };
  const aged = { ...JSON.parse(row.payload), freshUntil: Date.now() - 1000 };
  db()
    .prepare("UPDATE public_cache SET payload=? WHERE key=?")
    .run(JSON.stringify(aged), row.key);
  const bad: Query = async () => ({
    result: { ...base, error: "PROVIDER_INVALID_RESPONSE", outcome: "failed" },
  });
  const second = await publicSearch(input(), "c2", bad);
  assert.equal(second.stale, true);
  assert.equal(second.state, "ok");
  assert.equal(second.trips.length, 2);
  assert.match(second.detail, /última consulta/);
});

test("ClickBus blocked searches fall back to the public route reference price", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(
    "tests/fixtures/clickbus-route-product.html",
    "utf8",
  );
  const original = globalThis.fetch;
  let pages = 0;
  globalThis.fetch = async () => {
    pages++;
    return new Response(html, { status: 200 });
  };
  try {
    const blocked: Query = async () => ({
      result: { ...base, error: "PROVIDER_BLOCKED", outcome: "blocked" },
      blockedUntil: Date.now() + 900000,
    });
    const result = await publicSearch(
      input({ provider: "ClickBus" }),
      "c1",
      blocked,
    );
    assert.equal(result.state, "reference");
    assert.ok(result.reference && result.reference.lowPriceMinor > 0);
    assert.equal(result.trips.length, 0);
    // The route reference is cached, so another date does not fetch the page again.
    await publicSearch(
      input({
        provider: "ClickBus",
        date: new Date(Date.now() + 11 * 86400000).toISOString().slice(0, 10),
      }),
      "c1",
      blocked,
    );
    assert.equal(pages, 1);
    // Repeating the same blocked search (served from the short failure cache) still shows it.
    const again = await publicSearch(
      input({ provider: "ClickBus" }),
      "c1",
      blocked,
    );
    assert.equal(again.state, "reference");
    assert.ok(again.reference);
  } finally {
    globalThis.fetch = original;
  }
});

test("prewarm fills the cache for popular routes, skips blocked sources and respects the deadline", async () => {
  const { prewarmPopularRoutes, popularRoutes, WARM_DAYS } =
    await import("../src/lib/monitoring/search/prewarm");
  await health.recordProviderOutcome(
    "Embarca",
    { ...base, error: "PROVIDER_BLOCKED" },
    Date.now() + 600000,
  );
  const seen: string[] = [];
  const query: Query = async (_c, provider) => {
    seen.push(provider);
    return { result: okResult() };
  };
  const done = await prewarmPopularRoutes(Date.now() + 60000, query, 0);
  assert.equal(done.complete, true);
  assert.ok(!seen.includes("Embarca"));
  assert.equal(done.warmed, popularRoutes.length * WARM_DAYS * 3);
  const again = await prewarmPopularRoutes(Date.now() + 60000, query, 0);
  assert.equal(again.warmed, 0);
  db().prepare("DELETE FROM public_cache").run();
  const cut = await prewarmPopularRoutes(Date.now() - 1, query, 0);
  assert.equal(cut.complete, false);
});

test("the client key prefers the platform-set address over a spoofable header", () => {
  const platform = clientKey(
    new Headers({
      "x-vercel-forwarded-for": "203.0.113.9",
      "x-forwarded-for": "198.51.100.1, 203.0.113.9",
    }),
  );
  assert.equal(
    platform,
    clientKey(new Headers({ "x-vercel-forwarded-for": "203.0.113.9" })),
  );
  assert.notEqual(
    platform,
    clientKey(new Headers({ "x-forwarded-for": "198.51.100.1" })),
  );
});

test("identical searches that arrive together share one provider request", async () => {
  let calls = 0;
  const query: Query = async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 30));
    return { result: okResult() };
  };
  const results = await Promise.all(
    ["c1", "c2", "c3"].map((client) => publicSearch(input(), client, query)),
  );
  assert.equal(calls, 1);
  for (const r of results) assert.equal(r.state, "ok");
  // A failed shared request is released, so the next search can try again.
  const failing: Query = async () => {
    throw new Error("boom");
  };
  await assert.rejects(
    publicSearch(input({ provider: "Buser" }), "c4", failing),
  );
  const retry = await publicSearch(input({ provider: "Buser" }), "c4", query);
  assert.equal(calls, 2);
  assert.ok(retry.checkedAt > 0);
});

test("a healthy straggler does not erase a cooldown set by a newer block", async () => {
  const blockedUntil = Date.now() + 20 * 60000;
  await health.recordProviderOutcome(
    "Guanabara",
    { ...base, error: "PROVIDER_BLOCKED" },
    blockedUntil,
  );
  await health.recordProviderOutcome("Guanabara", okResult());
  assert.equal(await health.providerBlockedUntil("Guanabara"), blockedUntil);
});

test("ClickBus guidance-only answers also carry the public route reference price", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(
    "tests/fixtures/clickbus-route-product.html",
    "utf8",
  );
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(html, { status: 200 });
  try {
    const manual: Query = async () => ({
      result: { ...base, error: "MANUAL_ONLY", outcome: "manual" },
    });
    const result = await publicSearch(
      input({ provider: "ClickBus" }),
      "c1",
      manual,
    );
    assert.equal(result.state, "reference");
    assert.ok(result.reference && result.reference.lowPriceMinor > 0);
    // Other manual-only sources keep their plain guidance state.
    const gontijo = await publicSearch(
      input({ provider: "Gontijo" }),
      "c1",
      manual,
    );
    assert.equal(gontijo.state, "manual");
  } finally {
    globalThis.fetch = original;
  }
});

test("prewarm never hits one source twice in a row, resumes a cut round and keeps answers fresh for hours", async () => {
  const { prewarmPopularRoutes, pendingWarmups, interleave } =
    await import("../src/lib/monitoring/search/prewarm");
  const sample = interleave(
    ["A", "A", "A", "B", "B", "C"].map((provider, i) => ({
      provider,
      key: `r${i}`,
    })),
  );
  for (let i = 1; i < sample.length; i++)
    assert.notEqual(sample[i].provider, sample[i - 1].provider);

  db().prepare("DELETE FROM public_cache").run();
  db().prepare("DELETE FROM limits").run();
  const queue = await pendingWarmups();
  assert.ok(queue.length > 0);
  for (let i = 1; i < queue.length; i++)
    assert.notEqual(queue[i].provider, queue[i - 1].provider);
  const seen: string[] = [];
  const query: Query = async (_c, provider) => {
    seen.push(provider);
    return { result: okResult() };
  };
  // A round cut short leaves the rest due, and the next call continues from there.
  let calls = 0;
  const limited: Query = async (c, p, d) => {
    if (++calls > 5) throw new Error("budget");
    return query(c, p, d);
  };
  const first = await prewarmPopularRoutes(Date.now() + 60000, limited, 0);
  assert.equal(first.complete, true);
  assert.ok((await pendingWarmups()).length > 0);
  const second = await prewarmPopularRoutes(Date.now() + 60000, query, 0);
  assert.equal(second.complete, true);
  assert.equal((await pendingWarmups()).length, 0);
  for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1]);
  // Warm-up ignores the per-visitor limit and the answer stays fresh well past 30 minutes.
  const row = db()
    .prepare("SELECT payload FROM public_cache LIMIT 1")
    .get() as { payload: string };
  assert.ok(JSON.parse(row.payload).freshUntil > Date.now() + 3 * 3600_000);
});
