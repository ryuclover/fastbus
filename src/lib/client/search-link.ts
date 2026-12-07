import { cidadesSugeridas, valorCidade } from "./cidades-sugeridas";
import { providerIds, type ProvedorId } from "../../types/providers";

export type Benefit = "any" | "id50" | "id100";
/** "+N": o dia e os N seguintes. "±N": N dias antes e depois. "custom": data final livre. */
export type FlexMode = "0" | "+1" | "+2" | "+3" | "±1" | "±2" | "±3" | "custom";
export const MAX_RANGE_DAYS = 7;

export const flexOptions: { value: FlexMode; label: string }[] = [
  { value: "0", label: "Só neste dia" },
  { value: "+1", label: "Este dia e o seguinte" },
  { value: "+2", label: "Este dia e +2 dias" },
  { value: "+3", label: "Este dia e +3 dias" },
  { value: "±1", label: "1 dia antes e depois" },
  { value: "±2", label: "2 dias antes e depois" },
  { value: "±3", label: "3 dias antes e depois" },
  { value: "custom", label: "Escolher período…" },
];

export const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000)
    .toISOString()
    .slice(0, 10);
const diffDays = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) /
      86400000,
  );
const isIso = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** Lista os dias a consultar. Dias anteriores a `minDate` são descartados. */
export function expandDates(
  date: string,
  mode: FlexMode,
  endDate: string,
  minDate: string,
): { dates: string[]; error?: string } {
  if (!isIso(date) || date < minDate)
    return { dates: [], error: "Escolha uma data a partir de hoje." };
  let first = date;
  let span = 0;
  if (mode === "custom") {
    if (!isIso(endDate) || endDate < date)
      return {
        dates: [],
        error: "Escolha uma data final igual ou posterior à da ida.",
      };
    span = diffDays(date, endDate);
    if (span > MAX_RANGE_DAYS - 1)
      return {
        dates: [],
        error: `O período pode ter no máximo ${MAX_RANGE_DAYS} dias.`,
      };
  } else if (mode.startsWith("±")) {
    const n = Number(mode.slice(1));
    first = addDays(date, -n);
    span = n * 2;
  } else span = Number(mode.replace("+", ""));
  const dates = Array.from({ length: span + 1 }, (_, i) =>
    addDays(first, i),
  ).filter((d) => d >= minDate);
  return { dates };
}

export const citySlug = (value: string) =>
  value
    .replace("::", "-")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const cityBySlug = new Map(
  cidadesSugeridas.map((c) => [citySlug(valorCidade(c)), valorCidade(c)]),
);
const modeKey: Record<FlexMode, string> = {
  "0": "0",
  "+1": "mais1",
  "+2": "mais2",
  "+3": "mais3",
  "±1": "mm1",
  "±2": "mm2",
  "±3": "mm3",
  custom: "periodo",
};
const keyMode = Object.fromEntries(
  Object.entries(modeKey).map(([mode, key]) => [key, mode as FlexMode]),
);

export type SearchState = {
  origin: string;
  destination: string;
  date: string;
  mode: FlexMode;
  endDate: string;
  benefit: Benefit;
  providers: ProvedorId[];
};

/** Query string legível e estável: ?de=rio-de-janeiro-rj&para=sao-paulo-sp&data=2026-12-20 */
export function buildSearchQuery(state: SearchState) {
  const query = new URLSearchParams({
    de: citySlug(state.origin),
    para: citySlug(state.destination),
    data: state.date,
  });
  if (state.mode !== "0") query.set("dias", modeKey[state.mode]);
  if (state.mode === "custom" && state.endDate) query.set("ate", state.endDate);
  if (state.benefit !== "any") query.set("tipo", state.benefit);
  if (state.providers.length && state.providers.length < providerIds.length)
    query.set("fontes", state.providers.map((p) => p.toLowerCase()).join(","));
  return query.toString();
}

export type ParsedSearch = Partial<SearchState> & { runnable: boolean };

/** Lê um link compartilhado. Valores inválidos são ignorados; `runnable` diz se dá para buscar. */
export function parseSearchQuery(
  params: URLSearchParams,
  minDate: string,
): ParsedSearch | null {
  const origin = cityBySlug.get(params.get("de") ?? "");
  const destination = cityBySlug.get(params.get("para") ?? "");
  if (!origin && !destination && !params.get("data")) return null;
  const result: ParsedSearch = { runnable: false };
  if (origin) result.origin = origin;
  if (destination) result.destination = destination;
  const date = params.get("data");
  if (isIso(date) && date >= minDate) result.date = date;
  const mode = keyMode[params.get("dias") ?? "0"];
  if (mode) result.mode = mode;
  const end = params.get("ate");
  if (isIso(end)) result.endDate = end;
  const benefit = params.get("tipo");
  if (benefit === "id50" || benefit === "id100") result.benefit = benefit;
  const wanted = (params.get("fontes") ?? "")
    .split(",")
    .map((f) => providerIds.find((id) => id.toLowerCase() === f.trim()))
    .filter((id): id is ProvedorId => !!id);
  if (wanted.length) result.providers = [...new Set(wanted)];
  result.runnable = !!(
    origin &&
    destination &&
    origin !== destination &&
    result.date &&
    expandDates(result.date, result.mode ?? "0", result.endDate ?? "", minDate)
      .dates.length
  );
  return result;
}
