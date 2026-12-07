import { randomInt, timingSafeEqual } from "node:crypto";
import { db, rateLimit } from "../../server/db/database";
import { emailIndex, unseal } from "../../server/auth/crypto";
import { alertIsCurrent } from "./alert-validity";
import type { AlertPayload } from "./types";

/** Alerts by e-mail. The address is the account's own, confirmed with a 6-digit code. */
export class EmailError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
};
export type EmailSender = (message: EmailMessage) => Promise<void>;

export const emailConfigured = () => !!process.env.RESEND_API_KEY;
const sender = () =>
  process.env.FASTBUS_EMAIL_FROM || "FastBus <onboarding@resend.dev>";
const appUrl = () =>
  process.env.APP_ORIGIN ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "http://localhost:3000");

/** Resend's HTTP API: one request, no SDK, never logs the address or the body. */
export const sendViaResend: EmailSender = async (message) => {
  const key = process.env.RESEND_API_KEY;
  if (!key)
    throw new EmailError(503, "O envio por e-mail não está configurado.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: sender(),
      to: [message.to],
      subject: message.subject,
      text: message.text,
      html: message.html,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`EMAIL_HTTP_${response.status}`);
};

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ] as string,
  );
const brl = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const city = (value: string) => value.replace("::", " / ");
const day = (iso: string) => iso.split("-").reverse().join("/");
const benefitText = (b: string) =>
  b === "id_jovem_100"
    ? "ID Jovem 100%"
    : b === "id_jovem_50"
      ? "ID Jovem 50%"
      : "";

export function alertEmail(payload: AlertPayload): Omit<EmailMessage, "to"> {
  const route = `${city(payload.origin)} → ${city(payload.destination)}`;
  const benefit = benefitText(payload.benefit);
  const lines = [
    route,
    `${day(payload.date)}${payload.departure ? ` às ${payload.departure}` : ""} · ${payload.company}`,
    `${brl(payload.price)}${benefit ? ` · ${benefit}` : ""}`,
  ];
  const footer =
    "Preço e vagas vêm da própria fonte e podem mudar. Confirme taxas e o valor final antes de comprar.";
  const manage = `Para parar de receber, desative o e-mail no painel: ${appUrl()}/painel`;
  return {
    subject: `FastBus: ${route} por ${brl(payload.price)}`,
    text: [
      ...lines,
      "",
      `Ver na fonte: ${payload.url}`,
      "",
      footer,
      manage,
    ].join("\n"),
    html: `<div style="font-family:system-ui,Arial,sans-serif;max-width:520px;margin:auto;color:#12261f">
<h2 style="margin:0 0 4px">${escapeHtml(route)}</h2>
<p style="margin:0;color:#5f716a">${escapeHtml(lines[1])}</p>
<p style="font-size:28px;font-weight:700;margin:14px 0;color:#17624c">${escapeHtml(brl(payload.price))}${benefit ? ` <span style="font-size:14px;background:#ffefc2;color:#7a5200;padding:3px 9px;border-radius:99px">${escapeHtml(benefit)}</span>` : ""}</p>
<p><a href="${escapeHtml(payload.url)}" style="background:#17624c;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;display:inline-block">Ver na fonte</a></p>
<p style="font-size:12px;color:#5f716a">${escapeHtml(footer)}<br>${escapeHtml(manage)}</p></div>`,
  };
}

const maskEmail = (email: string) => {
  const [name, host] = email.split("@");
  return `${name.slice(0, 2)}${"*".repeat(Math.max(1, name.length - 2))}@${host}`;
};
const codeHash = (userId: string, email: string, code: string) =>
  emailIndex(`email-otp:${userId}:${email.toLowerCase()}:${code}`);

type ContactRow = {
  email_hash: string;
  verified: number;
  enabled: number;
  expires_at: number;
  code_hash: string | null;
};
export async function getEmailStatus(userId: string, email: string) {
  const row = (await db()
    .prepare("SELECT * FROM email_contacts WHERE user_id=?")
    .get(userId)) as ContactRow | undefined;
  const same = row && row.email_hash === emailIndex(email.toLowerCase());
  return {
    configured: emailConfigured(),
    address: maskEmail(email),
    verified: !!(same && row.verified),
    enabled: !!(same && row.verified && row.enabled),
    pendingCode: !!(
      same &&
      !row.verified &&
      row.code_hash &&
      row.expires_at > Date.now()
    ),
  };
}

export async function requestEmailCode(
  userId: string,
  email: string,
  send: EmailSender = sendViaResend,
) {
  if (!emailConfigured() && send === sendViaResend)
    throw new EmailError(
      503,
      "O envio por e-mail ainda não foi configurado neste servidor.",
    );
  if (
    !(await rateLimit(`email:code:${userId}`, 3, 3600000)) ||
    !(await rateLimit(
      `email:code:addr:${emailIndex(email.toLowerCase())}`,
      3,
      3600000,
    ))
  )
    throw new EmailError(429, "Aguarde uma hora antes de pedir outro código.");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const now = Date.now();
  await db()
    .prepare(
      `INSERT INTO email_contacts(user_id,email_hash,code_hash,attempts,expires_at,verified,enabled,updated_at)
       VALUES (?,?,?,0,?,0,0,?)
       ON CONFLICT(user_id) DO UPDATE SET email_hash=excluded.email_hash,code_hash=excluded.code_hash,
       attempts=0,expires_at=excluded.expires_at,verified=0,enabled=0,updated_at=excluded.updated_at`,
    )
    .run(
      userId,
      emailIndex(email.toLowerCase()),
      codeHash(userId, email, code),
      now + 15 * 60000,
      now,
    );
  await send({
    to: email,
    subject: `Seu código do FastBus: ${code}`,
    text: `Seu código de confirmação é ${code}. Ele vale por 15 minutos. Se você não pediu, ignore este e-mail.`,
    html: `<div style="font-family:system-ui,Arial,sans-serif"><p>Seu código de confirmação do FastBus:</p><p style="font-size:30px;letter-spacing:6px;font-weight:700">${code}</p><p style="color:#5f716a;font-size:13px">Vale por 15 minutos. Se você não pediu, ignore este e-mail.</p></div>`,
  });
}

export async function confirmEmailCode(
  userId: string,
  email: string,
  code: string,
) {
  const row = (await db()
    .prepare("SELECT * FROM email_contacts WHERE user_id=?")
    .get(userId)) as (ContactRow & { attempts: number }) | undefined;
  if (
    !row ||
    row.verified ||
    !row.code_hash ||
    row.email_hash !== emailIndex(email.toLowerCase()) ||
    row.expires_at <= Date.now()
  )
    throw new EmailError(400, "Código expirado. Peça um novo código.");
  // Conditional update: parallel guesses cannot all pass a read-then-write check.
  const counted = await db()
    .prepare(
      "UPDATE email_contacts SET attempts=attempts+1 WHERE user_id=? AND attempts<5",
    )
    .run(userId);
  if (!counted.changes)
    throw new EmailError(429, "Muitas tentativas. Peça um novo código.");
  const given = Buffer.from(codeHash(userId, email, code));
  const expected = Buffer.from(row.code_hash);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    throw new EmailError(400, "Código incorreto.");
  await db()
    .prepare(
      "UPDATE email_contacts SET verified=1,enabled=1,code_hash=NULL,updated_at=? WHERE user_id=?",
    )
    .run(Date.now(), userId);
}

export async function setEmailEnabled(userId: string, enabled: boolean) {
  const result = await db()
    .prepare(
      "UPDATE email_contacts SET enabled=?,updated_at=? WHERE user_id=? AND verified=1",
    )
    .run(enabled ? 1 : 0, Date.now(), userId);
  if (!result.changes)
    throw new EmailError(400, "Confirme o e-mail antes de ativar os avisos.");
}

/**
 * Sends current alerts to users with a confirmed, enabled e-mail. Each alert is claimed
 * once per user (primary key), independent of WhatsApp. Failures retry up to 3 times.
 */
export async function drainEmailAlerts(
  send: EmailSender = sendViaResend,
  deadline = Date.now() + 40_000,
  maxItems = 20,
) {
  if (!emailConfigured() && send === sendViaResend) return 0;
  const since = Date.now() - 24 * 3600000;
  // Claim alerts not yet attempted for e-mail.
  await db()
    .prepare(
      `INSERT OR IGNORE INTO email_deliveries(alert_id,user_id,status,attempts,next_at)
       SELECT a.id,a.user_id,'pending',0,? FROM alerts a
       JOIN monitors m ON m.id=a.monitor_id JOIN email_contacts c ON c.user_id=a.user_id
       WHERE a.created_at>? AND a.status!='cancelled' AND m.active=1 AND c.verified=1 AND c.enabled=1`,
    )
    .run(Date.now(), since);
  let sent = 0;
  for (let i = 0; i < maxItems && Date.now() < deadline; i++) {
    const row = (await db()
      .prepare(
        `SELECT d.alert_id,d.user_id,d.attempts,a.payload FROM email_deliveries d JOIN alerts a ON a.id=d.alert_id
         WHERE d.status='pending' AND d.next_at<=? ORDER BY d.next_at LIMIT 1`,
      )
      .get(Date.now())) as
      | { alert_id: string; user_id: string; attempts: number; payload: string }
      | undefined;
    if (!row) break;
    const claimed = await db()
      .prepare(
        "UPDATE email_deliveries SET status='sending',next_at=? WHERE alert_id=? AND status='pending'",
      )
      .run(Date.now() + 10 * 60000, row.alert_id);
    if (!claimed.changes) continue;
    const payload = unseal<AlertPayload>(row.payload, row.alert_id);
    const user = (await db()
      .prepare("SELECT profile FROM users WHERE id=?")
      .get(row.user_id)) as { profile: string } | undefined;
    const contact = (await db()
      .prepare(
        "SELECT email_hash FROM email_contacts WHERE user_id=? AND verified=1 AND enabled=1",
      )
      .get(row.user_id)) as { email_hash: string } | undefined;
    const email = user
      ? unseal<{ email: string }>(user.profile, row.user_id).email
      : "";
    if (
      !alertIsCurrent(payload) ||
      !email ||
      !contact ||
      contact.email_hash !== emailIndex(email.toLowerCase())
    ) {
      await db()
        .prepare(
          "UPDATE email_deliveries SET status='skipped' WHERE alert_id=?",
        )
        .run(row.alert_id);
      continue;
    }
    try {
      await send({ to: email, ...alertEmail(payload) });
      await db()
        .prepare(
          "UPDATE email_deliveries SET status='sent',sent_at=? WHERE alert_id=?",
        )
        .run(Date.now(), row.alert_id);
      sent++;
    } catch {
      const attempts = row.attempts + 1;
      await db()
        .prepare(
          "UPDATE email_deliveries SET status=?,attempts=?,next_at=? WHERE alert_id=?",
        )
        .run(
          attempts >= 3 ? "failed" : "pending",
          attempts,
          Date.now() + 15 * 60000 * attempts,
          row.alert_id,
        );
    }
  }
  return sent;
}
