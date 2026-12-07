import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
config({ quiet: true });
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { db } from "../../src/lib/server/db/database";
import { seal } from "../../src/lib/server/auth/crypto";
import { runOneQuery } from "../../src/lib/monitoring/alerts/scheduler";
import { drainAlerts } from "../../src/lib/monitoring/alerts/delivery";
import { drainEmailAlerts } from "../../src/lib/monitoring/alerts/email";
import { queryProvider } from "../../src/lib/monitoring/providers/query-provider";
import {
  claimWorker,
  releaseWorker,
} from "../../src/lib/monitoring/runtime/lease";
import {
  providerProxyPool,
  closeProviderProxies,
} from "../../src/lib/monitoring/providers/proxy";
import {
  syncWhatsApp,
  sendAlert,
  closeWhatsApp,
  sendVerification,
  sendDiagnosticMessage,
  whatsAppReady,
  checkpointWhatsApp,
} from "../../src/lib/monitoring/contact/whatsapp";
import { runDiagnostic } from "../../src/lib/monitoring/runtime/health-checks";
import { runSearchJob } from "../../src/lib/monitoring/search/manual-search";
import { closeClickBusBrowser } from "../../src/lib/scrapers/clickbus/browser";
import { purgeExpired } from "../../src/lib/server/db/maintenance";
const owner = randomUUID();
let stopping = false;
async function main() {
  seal("configuration-check", "startup");
  const proxies = providerProxyPool();
  if (!(await claimWorker(owner)))
    throw new Error("Já existe um worker ativo para este banco.");
  const heartbeat = setInterval(async () => {
    try {
      if (!(await claimWorker(owner))) stopping = true;
    } catch {
      stopping = true;
    }
  }, 10000);
  const shutdown = () => {
    stopping = true;
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  console.log(
    "[FastBus] Worker iniciado. Monitoramento persistente e consultas sequenciais.",
  );
  console.log(
    `[FastBus] Transporte HTTP das fontes: ${proxies.size ? `${proxies.size} proxy(s) configurado(s)` : "conexão direta"}.`,
  );
  console.log(
    `[FastBus] ClickBus: ${process.env.CLICKBUS_TRANSPORT === "browser" ? "navegador isolado com Browsec configurado" : "transporte HTTP legado"}.`,
  );
  try {
    while (!stopping) {
      try {
        await syncWhatsApp();
        await sendVerification();
        await runSearchJob(queryProvider);
        await runDiagnostic({
          query: queryProvider,
          ready: whatsAppReady,
          send: sendDiagnosticMessage,
        });
        await drainAlerts(sendAlert);
        await drainEmailAlerts();
        await runOneQuery(queryProvider);
        await purgeExpired();
        await db()
          .prepare(
            "UPDATE alerts SET status='expired' WHERE status='pending' AND created_at<?",
          )
          .run(Date.now() - 86400000);
        await db()
          .prepare("DELETE FROM alerts WHERE created_at<?")
          .run(Date.now() - 30 * 86400000);
      } catch {
        console.error(
          "[FastBus] Ciclo interrompido; nova tentativa em 5 segundos.",
        );
      }
      await delay(5000);
    }
  } finally {
    await closeClickBusBrowser();
    await closeProviderProxies();
    if (whatsAppReady()) await checkpointWhatsApp().catch(() => {});
    await closeWhatsApp();
    clearInterval(heartbeat);
    await releaseWorker(owner);
    await db()
      .prepare(
        "UPDATE whatsapp_service SET status='offline',qr=NULL,qr_expires=NULL WHERE desired=1",
      )
      .run();
  }
}
void main().catch((error) => {
  console.error(
    "[FastBus]",
    error instanceof Error ? error.message : "Falha ao iniciar",
  );
  process.exitCode = 1;
});
