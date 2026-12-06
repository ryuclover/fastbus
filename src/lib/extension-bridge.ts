"use client";
import { useEffect, useState } from "react";
import { api } from "./api-client";
import { clickBusSlug } from "./scrapers/clickbus/slug";
import type { BrowserSearchAnswer } from "./monitoring/search/browser-search";
import type { PublicSearchResult } from "./monitoring/search/public-search";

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
  action: "ping" | "clickbus-trips" | "clickbus-pages",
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

/** Versão da extensão instalada, ou null enquanto não responde. */
export function useExtension() {
  const [current, setCurrent] = useState<string | null>(version);
  useEffect(() => {
    install();
    listeners.add(setCurrent);
    askExtension<{ version?: string }>("ping", undefined, 1500)
      .then((reply) => {
        if (reply?.version) {
          version = reply.version;
          setCurrent(reply.version);
        }
      })
      .catch(() => {});
    return () => {
      listeners.delete(setCurrent);
    };
  }, []);
  return current;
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
  if ("need" in answer) throw new Error("EXTENSION_LOOP");
  return answer.result;
}
