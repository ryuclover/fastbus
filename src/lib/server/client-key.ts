import { digest } from "./crypto";

/**
 * Anonymous identifier of the caller for rate limits. On Vercel `x-vercel-forwarded-for`
 * is set by the platform and cannot be spoofed by the client, so it comes first.
 */
export function clientKey(headers: Headers) {
  const ip =
    headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    headers.get("x-real-ip") ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local";
  return digest(ip.slice(0, 64));
}
