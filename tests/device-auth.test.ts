import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";
import { rmSync } from "node:fs";
import { resolve, sep } from "node:path";
import { NextRequest } from "next/server";
import { db, closeDatabase } from "../src/lib/server/db/db";

const root = resolve("data", `device-auth-test-${randomUUID()}`);
process.env.FASTBUS_DATA_DIR = root;
process.env.FASTBUS_DATA_KEY = randomBytes(32).toString("hex");
process.env.APP_ORIGIN = "http://localhost:3000";
delete process.env.FASTBUS_CLOUD_MODE;

import {
  authenticateDevice,
  issueChallenge,
  keyHash,
  loginWithDevice,
  type DevicePublicKey,
  type LoginProof,
} from "../src/lib/server/auth/device-auth";
import { seal } from "../src/lib/server/auth/crypto";
import * as inbox from "../src/app/api/extension/inbox/route";
import * as challengeRoute from "../src/app/api/extension/challenge/route";
import * as loginRoute from "../src/app/api/extension/login/route";

after(() => {
  closeDatabase();
  if (!root.startsWith(resolve("data") + sep))
    throw new Error("Unsafe cleanup");
  rmSync(root, { recursive: true, force: true });
});

function newDevice() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const jwk = publicKey.export({ format: "jwk" });
  const key = {
    kty: "EC",
    crv: "P-256",
    x: jwk.x,
    y: jwk.y,
  } as DevicePublicKey;
  const sig = (message: string) =>
    sign("sha256", Buffer.from(message), {
      key: privateKey as KeyObject,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
  return { key, sig };
}
async function proof(
  device: ReturnType<typeof newDevice>,
): Promise<LoginProof> {
  const { nonce } = await issueChallenge();
  return {
    nonce,
    publicKey: device.key,
    signature: device.sig(`fastbus-device-login-v1:${nonce}`),
  };
}
const count = async (sql: string) =>
  ((await db().prepare(sql).get()) as { n: number }).n;

test("a new browser gets its own account without e-mail or password, and keeps it", async () => {
  const device = newDevice();
  const first = await loginWithDevice(await proof(device), {
    allowCreate: true,
  });
  assert.equal(first.created, true);
  const again = await loginWithDevice(await proof(device), {
    allowCreate: true,
  });
  assert.equal(again.created, false);
  assert.equal(again.userId, first.userId);
  assert.equal(await count("SELECT COUNT(*) AS n FROM devices"), 1);
});

test("a challenge works once, and a wrong signature or key is refused", async () => {
  const device = newDevice();
  const good = await proof(device);
  await loginWithDevice(good, { allowCreate: true });
  await assert.rejects(
    loginWithDevice(good, { allowCreate: true }),
    /validar a extensão/,
  );
  const other = newDevice();
  const stolen = await proof(device);
  await assert.rejects(
    loginWithDevice({ ...stolen, publicKey: other.key }, { allowCreate: true }),
    /validar a extensão/,
  );
  await assert.rejects(
    loginWithDevice(
      { ...(await proof(device)), signature: "A".repeat(86) },
      { allowCreate: true },
    ),
    /validar a extensão/,
  );
});

test("new browsers are refused when registration is closed, known ones still enter", async () => {
  const known = newDevice();
  await loginWithDevice(await proof(known), { allowCreate: true });
  await assert.rejects(
    loginWithDevice(await proof(newDevice()), { allowCreate: false }),
    /desativados/,
  );
  const again = await loginWithDevice(await proof(known), {
    allowCreate: false,
  });
  assert.equal(again.created, false);
});

test("signing in with an account attaches the browser to it and drops the empty browser-only account", async () => {
  const device = newDevice();
  const solo = await loginWithDevice(await proof(device), {
    allowCreate: true,
  });
  const owner = randomUUID();
  await db()
    .prepare(
      "INSERT INTO users(id,email_hash,profile,password,created_at) VALUES (?,?,?,?,?)",
    )
    .run(
      owner,
      randomUUID(),
      seal({ name: "Ana", email: "ana@example.com" }, owner),
      "x",
      Date.now(),
    );
  const linked = await loginWithDevice(await proof(device), {
    current: owner,
    allowCreate: true,
  });
  assert.equal(linked.linked, true);
  const row = (await db()
    .prepare("SELECT user_id FROM devices WHERE key_hash=?")
    .get(keyHash(device.key))) as { user_id: string };
  assert.equal(row.user_id, owner);
  const gone = await db()
    .prepare("SELECT id FROM users WHERE id=?")
    .get(solo.userId);
  assert.equal(gone, undefined);
});

function signedGet(device: ReturnType<typeof newDevice>, query = "", skew = 0) {
  const ts = String(Date.now() + skew);
  const path = `/api/extension/inbox${query}`;
  const keyId = keyHash(device.key);
  return new NextRequest(`http://localhost:3000${path}`, {
    headers: {
      "x-fastbus-key": keyId,
      "x-fastbus-ts": ts,
      "x-fastbus-sig": device.sig(
        `fastbus-device-request-v1:GET:${path}:${ts}`,
      ),
    },
  });
}

test("requests from the extension must be signed, fresh and for the exact path", async () => {
  const device = newDevice();
  await loginWithDevice(await proof(device), { allowCreate: true });
  const ok = await authenticateDevice(signedGet(device));
  assert.ok(ok.userId);
  await assert.rejects(
    authenticateDevice(signedGet(device, "", -5 * 60_000)),
    /não reconhecida/,
  );
  const forged = signedGet(device, "?after=0");
  const tampered = new NextRequest(
    "http://localhost:3000/api/extension/inbox?after=9",
    {
      headers: forged.headers,
    },
  );
  await assert.rejects(authenticateDevice(tampered), /não reconhecida/);
  await assert.rejects(
    authenticateDevice(signedGet(newDevice())),
    /não reconhecida/,
  );
});

test("the inbox returns this account's fresh opportunities as notifications and moves the cursor", async () => {
  const device = newDevice();
  const login = await loginWithDevice(await proof(device), {
    allowCreate: true,
  });
  const monitor = randomUUID();
  await db()
    .prepare(
      "INSERT INTO monitors(id,user_id,config,next_at,created_at) VALUES (?,?,?,?,?)",
    )
    .run(monitor, login.userId, seal({}, monitor), Date.now(), Date.now());
  const alert = randomUUID();
  const departureAt = Date.now() + 5 * 3600_000;
  const date = new Date(departureAt).toISOString().slice(0, 10);
  const payload = {
    origin: "Rio de Janeiro::RJ",
    destination: "Sao Paulo::SP",
    date,
    departure: "10:00",
    company: "Viação Teste",
    provider: "Buser",
    price: 89.9,
    priceMinor: 8990,
    benefit: "nenhuma",
    url: "https://www.buser.com.br/onibus/rio-de-janeiro-rj/sao-paulo-sp",
    observedAt: Date.now(),
    departureAt,
  };
  await db()
    .prepare(
      "INSERT INTO alerts(id,user_id,monitor_id,payload,status,next_at,created_at) VALUES (?,?,?,?,?,?,?)",
    )
    .run(
      alert,
      login.userId,
      monitor,
      seal(payload, alert),
      "pending",
      Date.now(),
      Date.now(),
    );
  const response = await inbox.GET(signedGet(device, "?after=0"));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.notifications.length, 1);
  assert.match(
    data.notifications[0].title,
    /Rio de Janeiro → Sao Paulo por R\$\s?89,90/,
  );
  assert.match(data.notifications[0].message, /Viação Teste/);
  assert.equal(data.notifications[0].url, payload.url);
  const next = await (
    await inbox.GET(signedGet(device, `?after=${data.cursor}`))
  ).json();
  assert.equal(next.notifications.length, 0);
});

test("the challenge and login routes only answer the site itself", async () => {
  const foreign = new NextRequest(
    "http://localhost:3000/api/extension/challenge",
    {
      method: "POST",
      headers: { origin: "https://evil.example" },
    },
  );
  assert.equal((await challengeRoute.POST(foreign)).status, 403);
  const own = new NextRequest("http://localhost:3000/api/extension/challenge", {
    method: "POST",
    headers: { origin: "http://localhost:3000" },
  });
  const issued = await (await challengeRoute.POST(own)).json();
  assert.match(issued.nonce, /^[A-Za-z0-9_-]{32}$/);
  const device = newDevice();
  process.env.FASTBUS_ALLOW_REGISTRATION = "true";
  const login = await loginRoute.POST(
    new NextRequest("http://localhost:3000/api/extension/login", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        nonce: issued.nonce,
        publicKey: device.key,
        signature: device.sig(`fastbus-device-login-v1:${issued.nonce}`),
      }),
    }),
  );
  assert.equal(login.status, 200);
  assert.match(login.headers.get("set-cookie") ?? "", /HttpOnly/i);
});
