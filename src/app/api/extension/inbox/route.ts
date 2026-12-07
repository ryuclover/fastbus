import { NextRequest } from "next/server";
import { rateLimit, db } from "@/lib/server/db/database";
import { unseal } from "@/lib/server/auth/crypto";
import { endpoint, HttpError, json } from "@/lib/server/http";
import { authenticateDevice } from "@/lib/server/auth/device-auth";
import { alertIsCurrent } from "@/lib/monitoring/alerts/alert-validity";
import type { AlertPayload } from "@/lib/monitoring/alerts/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const benefitLabel: Record<string, string> = {
  id_jovem_100: "ID Jovem 100%",
  id_jovem_50: "ID Jovem 50%",
};
const money = (value: number) =>
  value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const city = (value: string) => value.split("::")[0];

/** New opportunities for the account this browser belongs to; the extension turns them into notifications. */
export async function GET(request: NextRequest) {
  return endpoint(async () => {
    const device = await authenticateDevice(request);
    if (!(await rateLimit(`device-inbox:${device.deviceId}`, 60, 60 * 60_000)))
      throw new HttpError(429, "Muitas consultas. Aguarde.");
    const after = Number(request.nextUrl.searchParams.get("after") ?? 0);
    const since = Number.isSafeInteger(after) && after > 0 ? after : 0;
    const rows = (await db()
      .prepare(
        "SELECT id,payload,created_at FROM alerts WHERE user_id=? AND created_at>? AND status IN ('pending','in_flight','sent','uncertain') ORDER BY created_at ASC LIMIT 20",
      )
      .all(device.userId, since)) as {
      id: string;
      payload: string;
      created_at: number;
    }[];
    const notifications = rows.flatMap((row) => {
      const payload = unseal<AlertPayload>(row.payload, row.id);
      // An opportunity that already left must not ring a bell.
      if (!alertIsCurrent(payload)) return [];
      const benefit = benefitLabel[payload.benefit];
      return [
        {
          id: row.id,
          createdAt: row.created_at,
          title: `${city(payload.origin)} → ${city(payload.destination)} por ${money(payload.price)}`,
          message: [
            payload.company,
            `${payload.date.split("-").reverse().join("/")} às ${payload.departure}`,
            benefit,
            payload.provider,
          ]
            .filter(Boolean)
            .join(" · "),
          url: payload.url,
        },
      ];
    });
    return json({
      notifications,
      // Even when every row was stale, move the cursor past them.
      cursor: rows.length ? rows[rows.length - 1].created_at : since,
    });
  });
}
