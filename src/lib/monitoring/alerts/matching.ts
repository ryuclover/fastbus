import { brlCents, comparableCents } from "../../money";
import { locationKey } from "../../scrapers/shared/location";
import type { ResultItem } from "../../scrapers/shared/types";
import { supportsMonitoring } from "../providers/capabilities";
import { today, type MonitorConfig } from "./schema";

/** Regras puras: quais ofertas valem um aviso e qual consulta vem a seguir. */
const sourceDomains: Record<string, string[]> = {
  ClickBus: ["clickbus.com.br"],
  Guanabara: ["viajeguanabara.com.br"],
  Buser: ["buser.com.br"],
  Gontijo: ["gontijo.com.br"],
  Embarca: ["embarca.ai"],
  AguiaBranca: ["aguiabranca.com.br"],
  Mobifacil: ["mobifacil.com.br"],
  PassaroMarron: ["passaromarron.com.br"],
  Andorinha: ["andorinha.clickbus.com.br", "andorinha.com"],
  Reunidas: ["reunidas.com.br", "reunidas.clickbus.com.br"],
};
export function safePurchaseUrl(
  value: string | undefined,
  provider: string,
): string | null {
  try {
    const url = new URL(value || "");
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (sourceDomains[provider] || []).some(
        (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
      )
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}
export function matches(
  item: ResultItem,
  config: MonitorConfig,
  now = Date.now(),
) {
  if (item.departureAt !== undefined && item.departureAt <= now) return false;
  for (const [requested, reported] of [
    [
      config.originTerminal,
      item.evidence?.origin.terminal ?? item.originStop?.terminal,
    ],
    [
      config.destinationTerminal,
      item.evidence?.destination.terminal ?? item.destinationStop?.terminal,
    ],
  ]) {
    if (
      requested &&
      (!reported || locationKey(requested) !== locationKey(reported))
    )
      return false;
  }
  if (item.evidence && item.evidence.expiresAt <= now) return false;
  const cents = comparableCents(item),
    cap = brlCents(config.maxPrice);
  if (cents === null || cap === null || cents > cap) return false;
  if (
    (config.benefit !== "any" || item.tipoGratuidade?.startsWith("id_jovem")) &&
    config.origin.split("::")[1] === config.destination.split("::")[1]
  )
    return false;
  if (config.benefit === "any") return true;
  if (!item.vagasIdJovem || item.vagasIdJovem < 1) return false;
  return config.benefit === "id100"
    ? item.tipoGratuidade === "id_jovem_100"
    : ["id_jovem_100", "id_jovem_50"].includes(item.tipoGratuidade || "");
}
export function targetFor(config: MonitorConfig, cursor: number) {
  const providers = config.providers.filter((provider) =>
    supportsMonitoring(provider, config.benefit),
  );
  if (!providers.length) return null;
  const start = config.rollingWindow
    ? today()
    : config.startDate < today()
      ? today()
      : config.startDate;
  const end = config.rollingWindow
    ? new Date(Date.parse(start) + 13 * 86400000).toISOString().slice(0, 10)
    : config.endDate;
  if (start > end) return null;
  const days = Math.floor((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
  const index = cursor % (days * providers.length);
  if (config.rollingWindow) {
    // Rotate absolute calendar slots: advancing both the clock and a relative
    // offset skipped alternate departures when the worker ran once a day.
    const day = Math.floor(Date.parse(start) / 86400000);
    const anchor = Math.floor(Date.parse(config.startDate) / 86400000);
    const slot = (anchor + Math.floor(cursor / providers.length)) % 14;
    const offset = (slot - (day % 14) + 14) % 14;
    return {
      provider: providers[index % providers.length],
      date: new Date((day + offset) * 86400000).toISOString().slice(0, 10),
    };
  }
  return {
    provider: providers[index % providers.length],
    date: new Date(
      Date.parse(start) + Math.floor(index / providers.length) * 86400000,
    )
      .toISOString()
      .slice(0, 10),
  };
}
