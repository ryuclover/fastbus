import { NextRequest } from "next/server";
import { rateLimit } from "@/lib/server/db/database";
import { clientKey } from "@/lib/server/auth/client-key";
import { endpoint, HttpError, json, originCheck } from "@/lib/server/http";
import { issueChallenge } from "@/lib/server/auth/device-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One-time challenge the extension signs to prove it holds the device key. */
export async function POST(request: NextRequest) {
  return endpoint(async () => {
    originCheck(request);
    if (
      !(await rateLimit(
        `device-challenge:${clientKey(request.headers)}`,
        30,
        10 * 60_000,
      ))
    )
      throw new HttpError(429, "Muitas tentativas. Aguarde alguns minutos.");
    return json(await issueChallenge());
  });
}
