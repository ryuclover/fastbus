import { setTimeout as delay } from "node:timers/promises";
import { db } from "../../server/db/database";
import { unseal } from "../../server/auth/crypto";
import { alertIsCurrent } from "./alert-validity";
import type { AlertPayload } from "./types";

/** Entrega dos avisos pendentes, com reserva, nova tentativa e expiração. */
export class DeliveryUncertain extends Error {}

export async function deliverOne(
  send: (userId: string, payload: AlertPayload) => Promise<boolean>,
) {
  await db()
    .prepare(
      "UPDATE alerts SET status='uncertain' WHERE status='in_flight' AND next_at<=?",
    )
    .run(Date.now());
  const row = (await db()
    .prepare(
      `SELECT a.* FROM alerts a JOIN monitors m ON m.id=a.monitor_id
    WHERE a.status='pending' AND a.next_at<=? AND m.active=1 ORDER BY a.next_at LIMIT 1`,
    )
    .get(Date.now())) as
    | {
        id: string;
        user_id: string;
        payload: string;
        attempts: number;
      }
    | undefined;
  if (!row) return false;
  const payload = unseal<AlertPayload>(row.payload, row.id);
  // Stale opportunities remain visible in history, but must not trigger a late WhatsApp message.
  if (!alertIsCurrent(payload)) {
    await db()
      .prepare(
        "UPDATE alerts SET status='expired' WHERE id=? AND status='pending'",
      )
      .run(row.id);
    return true;
  }
  const reserved = await db()
    .prepare(
      "UPDATE alerts SET status='in_flight',next_at=? WHERE id=? AND status='pending' AND next_at<=? AND EXISTS(SELECT 1 FROM monitors m WHERE m.id=alerts.monitor_id AND m.active=1)",
    )
    .run(Date.now() + 10 * 60000, row.id, Date.now());
  if (!reserved.changes) return false;
  let sent: boolean;
  try {
    sent = await send(row.user_id, payload);
  } catch (error) {
    const attempts = row.attempts + 1;
    const status =
      error instanceof DeliveryUncertain
        ? "uncertain"
        : attempts >= 6
          ? "failed"
          : "pending";
    await db()
      .prepare(
        "UPDATE alerts SET attempts=?,status=?,next_at=? WHERE id=? AND status='in_flight'",
      )
      .run(
        attempts,
        status,
        Date.now() + Math.min(360, 2 ** attempts) * 60000,
        row.id,
      );
    return true;
  }
  if (sent) {
    await db()
      .prepare(
        "UPDATE alerts SET status='sent',sent_at=? WHERE id=? AND status='in_flight'",
      )
      .run(Date.now(), row.id);
    return "sent";
  }
  const current = alertIsCurrent(payload);
  await db()
    .prepare(
      "UPDATE alerts SET status=?,next_at=? WHERE id=? AND status='in_flight'",
    )
    .run(current ? "pending" : "expired", Date.now() + 60000, row.id);
  return current ? "deferred" : true;
}
/** Remove stale items in one pass so they cannot consume the daily send slot. */
export async function expireAlerts() {
  await db()
    .prepare(
      "UPDATE alerts SET status='expired' WHERE status='pending' AND created_at<?",
    )
    .run(Date.now() - 24 * 3600000);
}
export async function drainAlerts(
  send: (userId: string, payload: AlertPayload) => Promise<boolean>,
  deadline = Date.now() + 30000,
  maxItems = 20,
) {
  await expireAlerts();
  await db()
    .prepare(
      `UPDATE alerts SET next_at=? WHERE status='pending' AND next_at<=? AND NOT EXISTS(
    SELECT 1 FROM notification_contacts c JOIN contact_verifications v ON v.user_id=c.user_id AND v.phone=c.phone
    WHERE c.user_id=alerts.user_id AND c.enabled=1 AND v.status='verified')`,
    )
    .run(Date.now() + 60000, Date.now());
  for (let i = 0; i < maxItems && Date.now() < deadline; i++) {
    const result = await deliverOne(send);
    if (!result) break;
    if (result === "sent" && i + 1 < maxItems) {
      if (deadline - Date.now() < 5000) break;
      await delay(5000);
    }
  }
}
