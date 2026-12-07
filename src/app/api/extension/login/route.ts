import { NextRequest } from "next/server";
import { rateLimit } from "@/lib/server/db/database";
import { clientKey } from "@/lib/server/auth/client-key";
import { digest, token } from "@/lib/server/auth/crypto";
import { db, transaction } from "@/lib/server/db/database";
import {
  body,
  cookieName,
  currentUser,
  endpoint,
  HttpError,
  json,
  originCheck,
  sessionCookieOptions,
} from "@/lib/server/http";
import { loginProof, loginWithDevice } from "@/lib/server/auth/device-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const sessionDuration = 7 * 86400000;

/**
 * Having the extension counts as being signed in. Without a session this opens (or creates) the
 * account of this browser; with one, it attaches the browser to that account, so alerts created
 * there reach the extension.
 */
export async function POST(request: NextRequest) {
  return endpoint(async () => {
    originCheck(request);
    if (
      !(await rateLimit(
        `device-login:${clientKey(request.headers)}`,
        30,
        15 * 60_000,
      ))
    )
      throw new HttpError(429, "Muitas tentativas. Aguarde alguns minutos.");
    const proof = await body(request, loginProof);
    const current = await currentUser(request);
    const result = await loginWithDevice(proof, {
      current: current?.id,
      allowCreate: process.env.FASTBUS_ALLOW_REGISTRATION === "true",
    });
    const response = json({
      ok: true,
      created: result.created,
      linked: result.linked,
    });
    if (!current) {
      const value = token();
      await transaction(async () => {
        await db()
          .prepare("DELETE FROM sessions WHERE expires_at<=?")
          .run(Date.now());
        await db()
          .prepare(
            "INSERT INTO sessions(hash,user_id,expires_at) VALUES (?,?,?)",
          )
          .run(digest(value), result.userId, Date.now() + sessionDuration);
        await db()
          .prepare(
            "DELETE FROM sessions WHERE user_id=? AND hash NOT IN (SELECT hash FROM sessions WHERE user_id=? ORDER BY expires_at DESC LIMIT 5)",
          )
          .run(result.userId, result.userId);
      });
      response.cookies.set(cookieName, value, {
        ...sessionCookieOptions,
        maxAge: sessionDuration / 1000,
      });
    }
    return response;
  });
}
