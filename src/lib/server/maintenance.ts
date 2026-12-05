import { db } from "./database";

/** Removes expired rate limits, old send gates and expired sessions. Safe to run often. */
export async function purgeExpired(now = Date.now()) {
  await db().prepare("DELETE FROM limits WHERE reset_at<?").run(now);
  await db()
    .prepare("DELETE FROM outbound_gates WHERE next_at<?")
    .run(now - 86400000);
  await db().prepare("DELETE FROM sessions WHERE expires_at<?").run(now);
}
