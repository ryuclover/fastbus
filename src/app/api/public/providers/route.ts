import { endpoint, json } from "@/lib/server/http";
import { providerStatuses } from "@/lib/monitoring/providers/provider-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return endpoint(async () => json({ providers: await providerStatuses() }));
}
