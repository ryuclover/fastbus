import { NextRequest } from "next/server";
import { z } from "zod";
import {
  body,
  endpoint,
  HttpError,
  json,
  originCheck,
  requireUser,
} from "@/lib/server/http";
import {
  EmailError,
  confirmEmailCode,
  getEmailStatus,
  requestEmailCode,
  setEmailEnabled,
} from "@/lib/monitoring/alerts/email";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function guarded<T>(action: () => Promise<T>) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof EmailError)
      throw new HttpError(error.status, error.message);
    throw error;
  }
}
export async function GET(request: NextRequest) {
  return endpoint(async () => {
    const user = await requireUser(request);
    return json(await getEmailStatus(user.id, user.email));
  });
}
export async function POST(request: NextRequest) {
  return endpoint(async () => {
    originCheck(request);
    const user = await requireUser(request);
    const input = await body(
      request,
      z.discriminatedUnion("action", [
        z.object({ action: z.literal("request") }).strict(),
        z
          .object({
            action: z.literal("confirm"),
            code: z.string().regex(/^\d{6}$/, "Informe os 6 dígitos."),
          })
          .strict(),
        z.object({ action: z.literal("enable") }).strict(),
        z.object({ action: z.literal("disable") }).strict(),
      ]),
    );
    await guarded(async () => {
      if (input.action === "request")
        await requestEmailCode(user.id, user.email);
      else if (input.action === "confirm")
        await confirmEmailCode(user.id, user.email, input.code);
      else await setEmailEnabled(user.id, input.action === "enable");
    });
    return json(await getEmailStatus(user.id, user.email));
  });
}
