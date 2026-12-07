import { timingSafeEqual } from "node:crypto";
import { runCloudJob } from "@/lib/server/cloud/cloud-jobs";
import { json } from "@/lib/server/http";
import { drainEmailAlerts } from "@/lib/monitoring/alerts/email";
import { purgeExpired } from "@/lib/server/db/maintenance";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET
    ? Buffer.from(`Bearer ${process.env.CRON_SECRET}`)
    : null;
  const received = Buffer.from(request.headers.get("authorization") || "");
  if (
    !expected ||
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  )
    return json({ error: "Não autorizado." }, 401);
  try {
    const result = await runCloudJob("monitor");
    // E-mail needs no browser, so it goes out straight from this function.
    const emails = await drainEmailAlerts().catch((error) => {
      console.error(
        "[FastBus] Falha ao enviar e-mails:",
        error instanceof Error ? error.name : "erro",
      );
      return 0;
    });
    await purgeExpired().catch(() => {});
    return json({ ...result, emails });
  } catch {
    return json(
      {
        error:
          "A execução não foi concluída. Verifique a configuração e as cotas do plano gratuito.",
      },
      503,
    );
  }
}
