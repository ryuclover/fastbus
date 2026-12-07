import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { resolve, sep } from "node:path";
import { db, closeDatabase } from "../src/lib/server/db/db";

const root = resolve("data", `browser-search-test-${randomUUID()}`);
process.env.FASTBUS_DATA_DIR = root;
process.env.FASTBUS_DATA_KEY = randomBytes(32).toString("hex");
process.env.APP_ORIGIN = "http://localhost:3000";
delete process.env.FASTBUS_CLOUD_MODE;

import {
  browserSearch,
  browserSearchSchema,
  type BrowserSearchInput,
} from "../src/lib/monitoring/search/browser-search";

after(() => {
  closeDatabase();
  if (!root.startsWith(resolve("data") + sep))
    throw new Error("Unsafe cleanup");
  rmSync(root, { recursive: true, force: true });
});

const fixture = JSON.parse(
  readFileSync(
    new URL("./fixtures/clickbus/2026-11-18-online.json", import.meta.url),
    "utf8",
  ),
);
const pageHtml = `<script>self.__next_f.push(${JSON.stringify([
  1,
  `1:${JSON.stringify({ children: ["$", "c", null, { trips: [fixture.pageTrip] }] })}\n`,
])})</script>`;
const search = (benefit: "any" | "id50" | "id100") =>
  ({
    // The fixture date is in the past, so the schema is bypassed on purpose here.
    search: {
      origin: "Rio de Janeiro::RJ",
      destination: "Sao Paulo::SP",
      date: fixture.date,
      provider: "ClickBus",
      benefit,
    },
    trips: [fixture.searchTrip],
    offset: 0,
  }) as BrowserSearchInput;

test("an ID Jovem search first asks the browser for the trip pages, then answers with both quotas", async () => {
  const first = await browserSearch(search("any" as never), "t1");
  assert.ok("result" in first);
  const need = await browserSearch(search("id100"), "t1");
  assert.ok("need" in need);
  assert.deepEqual(need.need, [fixture.tripId]);
  const answer = await browserSearch(
    { ...search("id100"), pages: { [fixture.tripId]: pageHtml } },
    "t1",
  );
  assert.ok("result" in answer);
  const { result } = answer;
  assert.equal(result.provider, "ClickBus");
  assert.equal(result.state, "ok");
  assert.equal(result.cached, false);
  assert.ok(result.trips.length >= 1);
  assert.match(result.detail, /seu navegador/);
});

test("pages that do not match the trip never confirm a vacancy", async () => {
  const answer = await browserSearch(
    { ...search("id100"), pages: { [fixture.tripId]: "<html></html>" } },
    "t2",
  );
  assert.ok("result" in answer);
  assert.equal(answer.result.trips.length, 0);
  assert.equal(answer.result.state, "empty");
});

test("what the browser reports is never stored in the shared cache", async () => {
  await browserSearch(
    { ...search("id100"), pages: { [fixture.tripId]: pageHtml } },
    "t3",
  );
  const rows = await db()
    .prepare("SELECT COUNT(*) AS n FROM public_cache")
    .get();
  assert.equal((rows as { n: number }).n, 0);
});

test("the caller is rate limited on the first round of each search only", async () => {
  for (let i = 0; i < 90; i++) await browserSearch(search("any"), "limited");
  await assert.rejects(
    browserSearch(search("any"), "limited"),
    /Muitas buscas/,
  );
  // Follow-up rounds of a search already under way are not counted.
  assert.ok(
    "result" in
      (await browserSearch(
        { ...search("id100"), pages: { [fixture.tripId]: pageHtml } },
        "limited",
      )),
  );
});

test("the request schema caps the trips list and rejects unknown fields", () => {
  const future = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const base = {
    search: {
      origin: "Rio de Janeiro::RJ",
      destination: "Sao Paulo::SP",
      date: future,
      provider: "ClickBus",
      benefit: "any",
    },
    trips: [],
  };
  assert.ok(browserSearchSchema.safeParse(base).success);
  assert.ok(
    !browserSearchSchema.safeParse({ ...base, trips: new Array(1001).fill({}) })
      .success,
  );
  assert.ok(!browserSearchSchema.safeParse({ ...base, extra: 1 }).success);
});

const buserHtml = readFileSync(
  new URL("./fixtures/buser-rjsp.html", import.meta.url),
  "utf8",
);
const buser = (responses?: BrowserSearchInput["responses"]) =>
  ({
    search: {
      origin: "Rio de Janeiro::RJ",
      destination: "Sao Paulo::SP",
      date: "2026-12-20",
      provider: "Buser",
      benefit: "any",
    },
    trips: [],
    offset: 0,
    ...(responses ? { responses } : {}),
  }) as BrowserSearchInput;

test("any other source runs its own scraper with every HTTP call answered by the browser", async () => {
  const first = await browserSearch(buser(), "r1");
  assert.ok("fetch" in first);
  assert.equal(first.fetch.length, 1);
  const [request] = first.fetch;
  assert.equal(request.method, "GET");
  assert.match(request.url, /^https:\/\/www\.buser\.com\.br\/onibus\//);
  const second = await browserSearch(
    buser({
      [request.key]: { status: 200, contentType: "text/html", body: buserHtml },
    }),
    "r1",
  );
  assert.ok("result" in second);
  assert.equal(second.result.provider, "Buser");
  assert.equal(second.result.state, "ok");
  assert.equal(second.result.trips.length, 3);
  assert.equal(second.result.cached, false);
});

test("a block answered by the browser is reported but never recorded for everyone", async () => {
  const [request] = (
    (await browserSearch(buser(), "r2")) as { fetch: { key: string }[] }
  ).fetch;
  const answer = await browserSearch(
    buser({ [request.key]: { status: 429, body: "slow down" } }),
    "r2",
  );
  assert.ok("result" in answer);
  assert.equal(answer.result.state, "blocked");
  assert.ok(answer.result.retryAt);
  const health = await db()
    .prepare("SELECT COUNT(*) AS n FROM provider_health")
    .get();
  assert.equal((health as { n: number }).n, 0);
  const cache = await db()
    .prepare("SELECT COUNT(*) AS n FROM public_cache")
    .get();
  assert.equal((cache as { n: number }).n, 0);
});

test("an answer filed under the wrong key is ignored and the request is asked again", async () => {
  const answer = await browserSearch(
    buser({ "GET https://example.com/ ": { status: 200, body: buserHtml } }),
    "r3",
  );
  assert.ok("fetch" in answer);
});
