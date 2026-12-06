import { NextRequest } from "next/server";
import { body, endpoint, json, originCheck } from "@/lib/server/http";
import { clientKey } from "@/lib/monitoring/search/public-search";
import {
  BROWSER_SEARCH_BODY_LIMIT,
  browserSearch,
  browserSearchSchema,
} from "@/lib/monitoring/search/browser-search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Reads what the visitor's own browser collected (FastBus extension). Never cached or shared. */
export async function POST(request: NextRequest) {
  return endpoint(async () => {
    originCheck(request);
    const input = await body(
      request,
      browserSearchSchema,
      BROWSER_SEARCH_BODY_LIMIT,
    );
    return json(await browserSearch(input, clientKey(request.headers)));
  });
}
