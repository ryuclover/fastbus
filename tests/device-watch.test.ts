import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { resolve, sep } from "node:path";
import { NextRequest } from "next/server";
import { db, closeDatabase } from "../src/lib/server/db/db";

const root = resolve("data", `device-watch-test-${randomUUID()}`);
process.env.FASTBUS_DATA_DIR = root;
process.env.FASTBUS_DATA_KEY = randomBytes(32).toString("hex");
process.env.APP_ORIGIN = "http://localhost:3000";
delete process.env.FASTBUS_CLOUD_MODE;

import {
  issueChallenge,
  keyHash,
  loginWithDevice,
  type DevicePublicKey,
} from "../src/lib/server/auth/device-auth";
import { seal } from "../src/lib/server/auth/crypto";
import * as watch from "../src/app/api/extension/watch/route";
import * as inbox from "../src/app/api/extension/inbox/route";

after(() => {
  closeDatabase();
  if (!root.startsWith(resolve("data") + sep))
    throw new Error("Unsafe cleanup");
  rmSync(root, { recursive: true, force: true });
});

const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = pair.publicKey.export({ format: "jwk" });
const key = { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y } as DevicePublicKey;
const sig = (message: string) =>
  sign("sha256", Buffer.from(message), {
    key: pair.privateKey as KeyObject,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
function signed(path: string, payload?: unknown, method = "POST") {
  const ts = String(Date.now());
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-fastbus-key": keyHash(key),
      "x-fastbus-ts": ts,
      "x-fastbus-sig": sig(`fastbus-device-request-v1:${method}:${path}:${ts}`),
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
}
const day = (offset: number) =>
  new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

test("an account's alerts are searched from its own browser and become alerts and notifications", async () => {
  const { nonce } = await issueChallenge();
  const login = await loginWithDevice(
    {
      nonce,
      publicKey: key,
      signature: sig(`fastbus-device-login-v1:${nonce}`),
    },
    { allowCreate: true },
  );
  const date = day(10);
  const monitor = randomUUID();
  await db()
    .prepare(
      "INSERT INTO monitors(id,user_id,config,next_at,created_at) VALUES (?,?,?,?,?)",
    )
    .run(
      monitor,
      login.userId,
      seal(
        {
          origin: "Rio de Janeiro::RJ",
          destination: "Sao Paulo::SP",
          startDate: date,
          endDate: date,
          maxPrice: 400,
          intervalMinutes: 60,
          benefit: "any",
          providers: ["Buser"],
        },
        monitor,
      ),
      Date.now(),
      Date.now(),
    );

  const planned = await (
    await watch.POST(signed("/api/extension/watch", {}))
  ).json();
  assert.equal(planned.task.provider, "Buser");
  assert.equal(planned.task.date, date);
  assert.match(planned.task.label, /Rio de Janeiro → Sao Paulo/);

  const task = {
    monitorId: planned.task.monitorId,
    cursor: planned.task.cursor,
  };
  const asked = await (
    await watch.POST(signed("/api/extension/watch", { task }))
  ).json();
  assert.equal(asked.fetch.length, 1);
  assert.match(asked.fetch[0].url, /^https:\/\/www\.buser\.com\.br\//);

  const html = readFileSync(
    new URL("./fixtures/buser-rjsp.html", import.meta.url),
    "utf8",
  )
    .replaceAll("2026-12-20", date)
    .replaceAll("2026-12-21", day(11))
    .replaceAll("20/12", date.slice(8) + "/" + date.slice(5, 7))
    .replaceAll("21/12", day(11).slice(8) + "/" + day(11).slice(5, 7));
  const done = await (
    await watch.POST(
      signed("/api/extension/watch", {
        task,
        responses: {
          [asked.fetch[0].key]: {
            status: 200,
            contentType: "text/html",
            body: html,
          },
        },
      }),
    )
  ).json();
  assert.equal(done.done, true);
  assert.equal(done.blocked, false);
  assert.equal(done.found, true);

  const alerts = (await db()
    .prepare("SELECT COUNT(*) AS n FROM alerts WHERE user_id=?")
    .get(login.userId)) as { n: number };
  assert.equal(alerts.n, 1);
  const run = (await db()
    .prepare("SELECT code FROM query_runs WHERE monitor_id=?")
    .get(monitor)) as { code: string };
  assert.equal(run.code, "OK");
  const notified = await (
    await inbox.GET(signed("/api/extension/inbox?after=0", undefined, "GET"))
  ).json();
  assert.equal(notified.notifications.length, 1);

  // The next round moves on to the following query instead of repeating this one.
  const next = await (
    await watch.POST(signed("/api/extension/watch", {}))
  ).json();
  assert.equal(next.task.cursor, 1);
});

test("a block seen by the browser does not advance the rotation and is reported", async () => {
  const planned = await (
    await watch.POST(signed("/api/extension/watch", {}))
  ).json();
  const task = {
    monitorId: planned.task.monitorId,
    cursor: planned.task.cursor,
  };
  const asked = await (
    await watch.POST(signed("/api/extension/watch", { task }))
  ).json();
  const done = await (
    await watch.POST(
      signed("/api/extension/watch", {
        task,
        responses: { [asked.fetch[0].key]: { status: 429, body: "slow down" } },
      }),
    )
  ).json();
  assert.equal(done.blocked, true);
  const again = await (
    await watch.POST(signed("/api/extension/watch", {}))
  ).json();
  assert.equal(again.task.cursor, planned.task.cursor);
});

test("only the account's own monitors can be searched and unsigned calls are refused", async () => {
  const foreign = await (
    await watch.POST(
      signed("/api/extension/watch", {
        task: { monitorId: randomUUID(), cursor: 0 },
      }),
    )
  ).json();
  assert.equal(foreign.done, true);
  assert.match(foreign.status, /não encontrado/);
  const unsigned = await watch.POST(
    new NextRequest("http://localhost:3000/api/extension/watch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
  );
  assert.equal(unsigned.status, 401);
});
