import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { resolve, sep } from "node:path";
import { db, closeDatabase } from "../src/lib/server/db/db";
import { seal } from "../src/lib/server/auth/crypto";
import {
  EmailError,
  alertEmail,
  confirmEmailCode,
  drainEmailAlerts,
  getEmailStatus,
  requestEmailCode,
  setEmailEnabled,
  type EmailMessage,
} from "../src/lib/monitoring/alerts/email";
import type { AlertPayload } from "../src/lib/monitoring/alerts/types";

const root = resolve("data", `email-test-${randomUUID()}`);
process.env.FASTBUS_DATA_DIR = root;
process.env.FASTBUS_DATA_KEY = randomBytes(32).toString("hex");
process.env.APP_ORIGIN = "http://localhost:3000";
after(() => {
  closeDatabase();
  if (!root.startsWith(resolve("data") + sep))
    throw new Error("Unsafe cleanup");
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  for (const table of ["email_deliveries", "email_contacts", "limits"])
    db().prepare(`DELETE FROM ${table}`).run();
});

function user() {
  const id = randomUUID(),
    email = `${id.slice(0, 8)}@example.com`,
    monitor = randomUUID();
  db()
    .prepare(
      "INSERT INTO users(id,email_hash,profile,password,created_at) VALUES (?,?,?,?,?)",
    )
    .run(id, id, seal({ name: "Pessoa", email }, id), "unused", Date.now());
  db()
    .prepare(
      "INSERT INTO monitors(id,user_id,config,next_at,created_at) VALUES (?,?,?,?,?)",
    )
    .run(monitor, id, seal({}, monitor), Date.now(), Date.now());
  return { id, email, monitor };
}
function alert(u: ReturnType<typeof user>, over: Partial<AlertPayload> = {}) {
  const id = randomUUID();
  const payload: AlertPayload = {
    origin: "Rio de Janeiro::RJ",
    destination: "Sao Paulo::SP",
    date: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
    departure: "10:00",
    company: "Viação <Teste>",
    provider: "Buser",
    price: 99.9,
    benefit: "nenhuma",
    url: "https://www.buser.com.br/onibus/x",
    observedAt: Date.now(),
    ...over,
  };
  db()
    .prepare(
      "INSERT INTO alerts(id,user_id,monitor_id,payload,next_at,created_at) VALUES (?,?,?,?,?,?)",
    )
    .run(id, u.id, u.monitor, seal(payload, id), Date.now(), Date.now());
  return id;
}
const outbox = () => {
  const sent: EmailMessage[] = [];
  return { sent, send: async (m: EmailMessage) => void sent.push(m) };
};
async function verified(u: ReturnType<typeof user>) {
  const box = outbox();
  await requestEmailCode(u.id, u.email, box.send);
  const code = /\b(\d{6})\b/.exec(box.sent[0].subject)![1];
  await confirmEmailCode(u.id, u.email, code);
}

test("confirming the e-mail needs the emailed code, and a wrong code is refused", async () => {
  const u = user();
  const box = outbox();
  await requestEmailCode(u.id, u.email, box.send);
  assert.equal(box.sent[0].to, u.email);
  const code = /\b(\d{6})\b/.exec(box.sent[0].subject)![1];
  assert.equal((await getEmailStatus(u.id, u.email)).verified, false);
  const wrong = code === "000000" ? "111111" : "000000";
  await assert.rejects(
    confirmEmailCode(u.id, u.email, wrong),
    (e: unknown) => e instanceof EmailError && /incorreto/.test(e.message),
  );
  await confirmEmailCode(u.id, u.email, code);
  const status = await getEmailStatus(u.id, u.email);
  assert.equal(status.verified, true);
  assert.equal(status.enabled, true);
  assert.ok(!JSON.stringify(status).includes(u.email), "address is masked");
  await assert.rejects(confirmEmailCode(u.id, u.email, code));
});

test("code attempts are limited and requests are rate limited", async () => {
  const u = user();
  const box = outbox();
  await requestEmailCode(u.id, u.email, box.send);
  for (let i = 0; i < 5; i++)
    await assert.rejects(confirmEmailCode(u.id, u.email, "999999"));
  const code = /\b(\d{6})\b/.exec(box.sent[0].subject)![1];
  await assert.rejects(
    confirmEmailCode(u.id, u.email, code),
    (e: unknown) => e instanceof EmailError && e.status === 429,
  );
  await requestEmailCode(u.id, u.email, box.send);
  await requestEmailCode(u.id, u.email, box.send);
  await assert.rejects(
    requestEmailCode(u.id, u.email, box.send),
    (e: unknown) => e instanceof EmailError && e.status === 429,
  );
});

test("a confirmed user gets each alert exactly once; others get nothing", async () => {
  const a = user(),
    b = user();
  await verified(a);
  alert(a);
  alert(b);
  const box = outbox();
  assert.equal(await drainEmailAlerts(box.send), 1);
  assert.equal(box.sent.length, 1);
  assert.equal(box.sent[0].to, a.email);
  assert.match(box.sent[0].subject, /R\$\s?99,90/);
  assert.ok(
    box.sent[0].html.includes("Viação &lt;Teste&gt;"),
    "html is escaped",
  );
  assert.equal(await drainEmailAlerts(box.send), 0);
  assert.equal(box.sent.length, 1);
});

test("paused, expired or failing e-mail alerts are handled safely", async () => {
  const u = user();
  await verified(u);
  await setEmailEnabled(u.id, false);
  alert(u);
  const box = outbox();
  assert.equal(await drainEmailAlerts(box.send), 0);
  await setEmailEnabled(u.id, true);
  // Still-valid alerts from the pause are delivered on reactivation; stale ones are skipped.
  alert(u, { date: "2020-01-01" });
  assert.equal(await drainEmailAlerts(box.send), 1);
  assert.equal(box.sent.length, 1);
  const id = alert(u);
  let calls = 0;
  const flaky = async () => {
    calls++;
    throw new Error("EMAIL_HTTP_500");
  };
  assert.equal(await drainEmailAlerts(flaky), 0);
  const row = db()
    .prepare("SELECT status,attempts FROM email_deliveries WHERE alert_id=?")
    .get(id) as { status: string; attempts: number };
  assert.equal(row.status, "pending");
  assert.equal(row.attempts, 1);
  assert.equal(calls, 1);
});

test("alert e-mail carries the source link and a way to stop", () => {
  const message = alertEmail({
    origin: "Rio de Janeiro::RJ",
    destination: "Sao Paulo::SP",
    date: "2026-12-20",
    departure: "10:00",
    company: "X",
    provider: "Buser",
    price: 50,
    benefit: "id_jovem_100",
    url: "https://www.buser.com.br/onibus/x",
    observedAt: Date.now(),
  });
  assert.match(message.text, /ID Jovem 100%/);
  assert.match(message.text, /buser\.com\.br/);
  assert.match(message.text, /\/painel/);
});

test("parallel wrong guesses never exceed the attempt limit", async () => {
  const u = user();
  const box = outbox();
  await requestEmailCode(u.id, u.email, box.send);
  const results = await Promise.allSettled(
    Array.from({ length: 12 }, () => confirmEmailCode(u.id, u.email, "999999")),
  );
  const guessed = results.filter(
    (r) =>
      r.status === "rejected" &&
      r.reason instanceof EmailError &&
      r.reason.status === 400,
  ).length;
  assert.equal(guessed, 5);
});
