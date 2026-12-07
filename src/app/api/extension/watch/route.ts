import { NextRequest } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/server/db/database";
import { body, endpoint, HttpError, json } from "@/lib/server/http";
import { authenticateDevice } from "@/lib/server/auth/device-auth";
import {
  planDeviceTask,
  runDeviceTask,
} from "@/lib/monitoring/alerts/device-watch";
import {
  BROWSER_SEARCH_BODY_LIMIT,
  browserSearchSchema,
} from "@/lib/monitoring/search/browser-search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const input = z
  .object({
    task: z
      .object({
        monitorId: z.string().uuid(),
        cursor: z.number().int().min(0).max(100000),
      })
      .strict()
      .optional(),
    trips: browserSearchSchema.shape.trips,
    pages: browserSearchSchema.shape.pages,
    responses: browserSearchSchema.shape.responses,
  })
  .strict();

/** Search the account's alerts from the user's own computer (called by the extension, signed). */
export async function POST(request: NextRequest) {
  return endpoint(async () => {
    const device = await authenticateDevice(request);
    if (!(await rateLimit(`device-watch:${device.deviceId}`, 600, 60 * 60_000)))
      throw new HttpError(429, "Muitas consultas. Aguarde.");
    const data = await body(request, input, BROWSER_SEARCH_BODY_LIMIT);
    if (!data.task) {
      const task = await planDeviceTask(device.userId);
      return json(task ? { task } : { idle: true });
    }
    return json(
      await runDeviceTask(device.userId, {
        monitorId: data.task.monitorId,
        cursor: data.task.cursor,
        trips: data.trips,
        pages: data.pages,
        responses: data.responses,
      }),
    );
  });
}
