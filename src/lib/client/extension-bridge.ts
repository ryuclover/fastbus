"use client";
import { useEffect, useState } from "react";
import { api } from "./api-client";
import { clickBusSlug } from "../scrapers/clickbus/slug";
import type { BrowserSearchAnswer } from "../monitoring/search/browser-search";
import type { PublicSearchResult } from "../monitoring/search/public-search";

/** Conversa com a extensão "FastBus: buscar com meu navegador", quando instalada. */
type Reply = { ok: boolean; data?: unknown; error?: string };
const pending = new Map<
  string,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>();
const listeners = new Set<(version: string | null) => void>();
let version: string | null = null;
let installed = false;

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin)
      return;
    const message = event.data as {
      fastbus?: string;
      id?: string;
      version?: string;
    } & Reply;
    if (!message || typeof message !== "object") return;
    if (message.fastbus === "ready" && typeof message.version === "string") {
      version = message.version;
      listeners.forEach((listener) => listener(version));
    }
    if (message.fastbus === "response" && message.id) {
      const waiting = pending.get(message.id);
      if (!waiting) return;
      pending.delete(message.id);
      if (message.ok) waiting.resolve(message.data);
      else waiting.reject(new Error(message.error || "EXTENSION_FAILED"));
    }
  });
}

export function askExtension<T>(
  action:
    | "ping"
    | "clickbus-trips"
    | "clickbus-pages"
    | "fetch"
    | "login"
    | "watch-get"
    | "watch-set"
    | "watch-run",
  payload: unknown,
  timeoutMs: number,
): Promise<T> {
  install();
  return new Promise<T>((resolve, reject) => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("EXTENSION_TIMEOUT"));
    }, timeoutMs);
    pending.set(id, {
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value as T);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
    window.postMessage(
      { fastbus: "request", id, action, payload },
      window.location.origin,
    );
  });
}

let missingUntil = 0;
/** Confirma na hora se a extensão responde (a lista de buscas pode rodar antes do aviso inicial). */
export async function detectExtension(): Promise<boolean> {
  if (version) return true;
  if (Date.now() < missingUntil) return false;
  try {
    const reply = await askExtension<{ version?: string }>(
      "ping",
      undefined,
      1200,
    );
    if (reply?.version) {
      version = reply.version;
      listeners.forEach((listener) => listener(version));
      return true;
    }
  } catch {
    /* sem extensão */
  }
  missingUntil = Date.now() + 60_000;
  return false;
}

/** Versão da extensão instalada (ou null) e se a verificação inicial já terminou. */
export function useExtension() {
  const [current, setCurrent] = useState<string | null>(version);
  const [checked, setChecked] = useState(!!version);
  useEffect(() => {
    install();
    const listener = (value: string | null) => {
      setCurrent(value);
      setChecked(true);
    };
    listeners.add(listener);
    detectExtension()
      .then((found) => {
        if (found) listener(version);
      })
      .finally(() => setChecked(true));
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return { version: current, checked };
}

type Search = {
  origin: string;
  destination: string;
  date: string;
  benefit: "any" | "id50" | "id100";
};
/** ClickBus lida pelo navegador de quem busca; o servidor só interpreta e devolve. */
export async function searchClickBusWithExtension(
  search: Search,
): Promise<PublicSearchResult> {
  const [origin, originUF] = search.origin.split("::");
  const [destination, destinationUF] = search.destination.split("::");
  const collected = await askExtension<{ trips?: unknown[]; error?: string }>(
    "clickbus-trips",
    {
      from: clickBusSlug(origin, originUF),
      to: clickBusSlug(destination, destinationUF),
      date: search.date,
      benefit: search.benefit !== "any",
    },
    70000,
  );
  if (!collected?.trips) throw new Error(collected?.error || "EXTENSION_EMPTY");
  const request = (pages?: Record<string, string>) =>
    api<BrowserSearchAnswer>("/api/public/browser-search", "POST", {
      search: { ...search, provider: "ClickBus" },
      trips: collected.trips,
      ...(pages ? { pages } : {}),
    });
  let answer = await request();
  if ("need" in answer) {
    const read = await askExtension<{
      pages?: Record<string, string>;
      error?: string;
    }>("clickbus-pages", { ids: answer.need }, 150000);
    if (read?.error) throw new Error(read.error);
    answer = await request(read?.pages ?? {});
  }
  if (!("result" in answer)) throw new Error("EXTENSION_LOOP");
  return answer.result;
}

/** Fontes que a extensão consegue buscar pelo navegador (as demais só orientam o usuário). */
export const EXTENSION_PROVIDERS = new Set([
  "ClickBus",
  "Buser",
  "Guanabara",
  "Embarca",
  "AguiaBranca",
  "Mobifacil",
  "PassaroMarron",
  "Andorinha",
  "Reunidas",
]);
type RemoteRequest = { key: string };
type RemoteResponse = Record<string, unknown>;
const MAX_ROUNDS = 7;

/** Qualquer fonte da lista: o servidor interpreta, o navegador de quem busca faz as chamadas. */
export async function searchWithExtension(
  provider: string,
  search: Search,
): Promise<PublicSearchResult> {
  if (provider === "ClickBus") return searchClickBusWithExtension(search);
  // A versão 1.0.x só sabia buscar a ClickBus; sem isto o pedido ficaria sem resposta.
  if (
    !version ||
    version.localeCompare("1.1.0", undefined, { numeric: true }) < 0
  )
    throw new Error("EXTENSION_OUTDATED");
  const responses: Record<string, RemoteResponse> = {};
  let blocked = false;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const answer = await api<
      | { result: PublicSearchResult }
      | { fetch: (RemoteRequest & Record<string, unknown>)[] }
    >("/api/public/browser-search", "POST", {
      search: { ...search, provider },
      ...(round ? { responses } : {}),
    });
    if ("result" in answer) return answer.result;
    // Depois de um bloqueio o servidor só precisa ver a resposta para registrar a pausa.
    if (blocked) throw new Error("EXTENSION_BLOCKED");
    const got = await askExtension<{
      responses?: Record<string, RemoteResponse>;
      stopped?: string | null;
      error?: string;
    }>("fetch", { requests: answer.fetch }, 150000);
    if (got?.error || !got?.responses)
      throw new Error(got?.error || "EXTENSION_EMPTY");
    Object.assign(responses, got.responses);
    if (got.stopped) blocked = true;
  }
  throw new Error("EXTENSION_ROUNDS");
}

type DeviceProof = {
  nonce: string;
  publicKey: { kty: string; crv: string; x: string; y: string };
  signature: string;
};
let sessionAttempt: Promise<boolean> | undefined;
/**
 * Ter a extensão vale como estar logado: ela assina um desafio do servidor e o servidor abre a
 * conta deste navegador (ou liga o navegador à conta que já está aberta). Devolve true se algo
 * mudou no servidor, para a página recarregar o estado da conta.
 */
export function ensureDeviceSession(): Promise<boolean> {
  sessionAttempt ??= (async () => {
    if (!(await detectExtension())) return false;
    const { nonce } = await api<{ nonce: string }>(
      "/api/extension/challenge",
      "POST",
    );
    const proof = await askExtension<DeviceProof>("login", { nonce }, 10000);
    const result = await api<{ created: boolean; linked: boolean }>(
      "/api/extension/login",
      "POST",
      proof,
    );
    return result.created || result.linked;
  })().catch(() => false);
  return sessionAttempt;
}
/** Uma tentativa por carregamento da página, para não repetir o desafio sem necessidade. */
export function resetDeviceSession() {
  sessionAttempt = undefined;
}
