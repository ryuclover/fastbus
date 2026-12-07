import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

/**
 * Lets a provider scraper run without making its own HTTP calls: every request is looked up in
 * answers the visitor's browser extension already fetched. A request with no answer yet is
 * recorded and the run stops, so the caller can ask the extension and run the scraper again.
 */
export type RemoteRequest = {
  key: string;
  url: string;
  method: "GET" | "POST";
  body?: string;
  headers: Record<string, string>;
};
export type RemoteResponse = {
  status: number;
  contentType?: string;
  retryAfter?: string;
  date?: string;
  body: string;
};
export type RemoteSession = {
  responses: Record<string, RemoteResponse>;
  needs: Map<string, RemoteRequest>;
};
export class RemoteResponseNeeded extends Error {
  constructor() {
    super("REMOTE_RESPONSE_NEEDED");
  }
}

const sessions = new AsyncLocalStorage<RemoteSession>();
export const currentRemote = () => sessions.getStore();
export const runWithRemote = <T>(
  session: RemoteSession,
  fn: () => Promise<T>,
) => sessions.run(session, fn);
export const newRemoteSession = (
  responses: Record<string, RemoteResponse> = {},
): RemoteSession => ({ responses, needs: new Map() });

const FORWARDED_HEADERS = new Set([
  "accept",
  "accept-language",
  "content-type",
  "referer",
  "x-parse-application-id",
]);
export function requestKey(method: string, url: string, body?: string) {
  const digest = body
    ? createHash("sha1").update(body).digest("hex").slice(0, 16)
    : "";
  return `${method} ${url} ${digest}`.trim();
}

/** Same contract as fetch for the calls the scrapers make (GET/POST, text bodies). */
export async function remoteFetch(
  session: RemoteSession,
  input: string | URL | Request,
  options: RequestInit = {},
): Promise<Response> {
  const url = typeof input === "string" ? input : input.toString();
  const method = (options.method ?? "GET").toUpperCase();
  const body = typeof options.body === "string" ? options.body : undefined;
  if ((method !== "GET" && method !== "POST") || (options.body && !body))
    throw new Error("REMOTE_REQUEST_UNSUPPORTED");
  const key = requestKey(method, url, body);
  const answer = session.responses[key];
  if (!answer) {
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(
      (options.headers as Record<string, string> | undefined) ?? {},
    ))
      if (FORWARDED_HEADERS.has(name.toLowerCase()))
        headers[name.toLowerCase()] = String(value);
    session.needs.set(key, {
      key,
      url,
      method: method as "GET" | "POST",
      ...(body ? { body } : {}),
      headers,
    });
    throw new RemoteResponseNeeded();
  }
  const headers = new Headers();
  if (answer.contentType) headers.set("content-type", answer.contentType);
  if (answer.retryAfter) headers.set("retry-after", answer.retryAfter);
  if (answer.date) headers.set("date", answer.date);
  const empty = [101, 204, 205, 304].includes(answer.status);
  return new Response(empty ? null : answer.body, {
    status: answer.status,
    headers,
  });
}
