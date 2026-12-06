import { NextRequest } from "next/server";
import { body, endpoint, json, originCheck } from "@/lib/server/http";
import {
  clientKey,
  publicSearch,
  publicSearchSchema,
} from "@/lib/monitoring/search/public-search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Anonymous search: one source and one date per request. */
export async function POST(request: NextRequest) {
  return endpoint(async () => {
    originCheck(request);
    const input = await body(request, publicSearchSchema);
    return json(await publicSearch(input, clientKey(request.headers)));
  });
}
