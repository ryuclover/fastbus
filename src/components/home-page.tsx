"use client";
import { ThemeToggle } from "@/components/theme-toggle";
import { ExtensionCard } from "@/components/extension-card";
import {
  EXTENSION_PROVIDERS,
  detectExtension,
  ensureDeviceSession,
  searchWithExtension,
} from "@/lib/client/extension-bridge";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ArrowLeftRight,
  Bell,
  Bus,
  CheckCircle2,
  CircleSlash,
  ExternalLink,
  Info,
  Loader2,
  RefreshCw,
  Share2,
  Search,
  ShieldAlert,
  Ticket,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import { cidadesSugeridas, valorCidade } from "@/lib/client/cidades-sugeridas";
import { today } from "@/lib/monitoring/alerts/schema";
import { supportsMonitoring } from "@/lib/monitoring/providers/capabilities";
import {
  PROVIDER_CAPABILITIES,
  providerIds,
  type ProvedorId,
} from "@/types/providers";
import type { ProviderStatus } from "@/lib/monitoring/providers/provider-health";
import type { PublicSearchResult } from "@/lib/monitoring/search/public-search";
import type { SearchTrip } from "@/types/manual-search";
import { api } from "@/lib/client/api-client";
import {
  addDays,
  buildSearchQuery,
  expandDates,
  flexOptions,
  parseSearchQuery,
  type Benefit,
  type FlexMode,
} from "@/lib/client/search-link";
import "@/app/home.css";

type Slot = PublicSearchResult | { error: string };
type Progress = Record<
  string,
  { loading: boolean; slots: Record<string, Slot> }
>;

const dailyCloud = process.env.NEXT_PUBLIC_FASTBUS_CLOUD_MODE === "daily";
const cityLabel = (v: string) => v.replace("::", " / ");
const money = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dayLabel = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  });
const clock = (n: number) =>
  new Date(n).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  });
const ago = (ms: number) => {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (m < 1) return "agora há pouco";
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `há ${h} h` : `há ${Math.round(h / 24)} d`;
};
const isResult = (slot: Slot | undefined): slot is PublicSearchResult =>
  !!slot && !("error" in slot);

const stateText: Record<string, string> = {
  working: "Funcionando",
  unstable: "Instável",
  down: "Fora do ar",
  blocked: "Em pausa",
  manual: "Só orientação",
  unknown: "Sem teste recente",
};
const benefitLabels: Record<Benefit, string> = {
  any: "Passagem comum",
  id50: "ID Jovem 50%",
  id100: "ID Jovem 100%",
};

/** Motivo curto e legível da falha, no lugar de uma mensagem genérica. */
function reason(text: string | undefined, fallback: string) {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (!clean || /^[A-Z0-9_]+$/.test(clean)) return fallback;
  return clean.length > 110 ? `${clean.slice(0, 107)}…` : clean;
}

function slotSummary(slot: Slot | undefined) {
  if (!slot) return { tone: "idle", text: "Aguardando" };
  if (!isResult(slot))
    return { tone: "bad", text: reason(slot.error, "Falhou. Tente de novo.") };
  switch (slot.state) {
    case "ok":
      return {
        tone: "ok",
        text: `${slot.trips.length} ${slot.trips.length === 1 ? "opção" : "opções"}${slot.partial ? " (parcial)" : ""}`,
      };
    case "empty":
      return { tone: "idle", text: "Sem passagens" };
    case "unsupported":
      return { tone: "idle", text: "Não opera esta rota" };
    case "manual":
      return { tone: "info", text: "Consulte no site" };
    case "reference":
      return {
        tone: "info",
        text: slot.reference
          ? `A partir de ${money(slot.reference.lowPriceMinor / 100)}`
          : "Referência da rota",
      };
    case "blocked":
      return {
        tone: "warn",
        text: slot.retryAt ? `Em pausa até ${clock(slot.retryAt)}` : "Em pausa",
      };
    default:
      return {
        tone: "bad",
        text: reason(slot.detail, "Falhou. Tente de novo."),
      };
  }
}

export default function Home() {
  const [origin, setOrigin] = useState("Rio de Janeiro::RJ");
  const [destination, setDestination] = useState("Sao Paulo::SP");
  const [date, setDate] = useState("");
  const [minDate, setMinDate] = useState("");
  const [mode, setMode] = useState<FlexMode>("0");
  const [copied, setCopied] = useState(false);
  const [endDate, setEndDate] = useState("");
  const [benefit, setBenefit] = useState<Benefit>("any");
  const [chosen, setChosen] = useState<ProvedorId[]>([...providerIds]);
  const [statuses, setStatuses] = useState<ProviderStatus[]>([]);
  const [progress, setProgress] = useState<Progress>({});
  const [searched, setSearched] = useState<{
    origin: string;
    destination: string;
    dates: string[];
    benefit: Benefit;
    providers: ProvedorId[];
  } | null>(null);
  const [sort, setSort] = useState<"price" | "time">("price");
  const [onlyProvider, setOnlyProvider] = useState("");
  const [onlyDate, setOnlyDate] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [alertPrice, setAlertPrice] = useState("");
  const [alertBusy, setAlertBusy] = useState("");
  const [alertNote, setAlertNote] = useState("");
  const [shown, setShown] = useState(20);
  const run = useRef(0);

  useEffect(() => {
    setMinDate(today());
    setDate(addDays(today(), 7));
    // Link compartilhado: preenche o formulário e já busca.
    const shared = parseSearchQuery(
      new URLSearchParams(window.location.search),
      today(),
    );
    if (!shared) return;
    const next = {
      origin: shared.origin ?? "Rio de Janeiro::RJ",
      destination: shared.destination ?? "Sao Paulo::SP",
      date: shared.date ?? addDays(today(), 7),
      mode: shared.mode ?? "0",
      endDate: shared.endDate ?? "",
      benefit: shared.benefit ?? "any",
      providers: (shared.providers ?? [...providerIds]).filter(
        (id) =>
          (shared.benefit ?? "any") === "any" ||
          supportsMonitoring(id, shared.benefit ?? "any"),
      ),
    };
    setOrigin(next.origin);
    setDestination(next.destination);
    setDate(next.date);
    setMode(next.mode);
    setEndDate(next.endDate);
    setBenefit(next.benefit);
    if (shared.providers) setChosen(next.providers);
    if (shared.runnable && next.providers.length)
      void runSearch(next, { skipUrl: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const loadStatus = useCallback(async () => {
    try {
      const r = await api<{ providers: ProviderStatus[] }>(
        "/api/public/providers",
      );
      setStatuses(r.providers);
    } catch {
      /* status is informative only */
    }
  }, []);
  useEffect(() => {
    void loadStatus();
    const t = setInterval(() => void loadStatus(), 60000);
    return () => clearInterval(t);
  }, [loadStatus]);

  const statusOf = (id: string) => statuses.find((s) => s.id === id);
  const available = (id: ProvedorId) =>
    benefit === "any" || supportsMonitoring(id, benefit);
  const active = chosen.filter(available);
  const busy = Object.values(progress).some((p) => p.loading);

  function toggle(id: ProvedorId) {
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  }
  function changeBenefit(next: Benefit) {
    setBenefit(next);
    if (next !== "any")
      setChosen((c) => {
        const keep = c.filter((id) => supportsMonitoring(id, next));
        return keep.length
          ? keep
          : providerIds.filter((id) => supportsMonitoring(id, next));
      });
  }
  function swap() {
    setOrigin(destination);
    setDestination(origin);
  }

  async function ask(
    provider: ProvedorId,
    day: string,
    o: string,
    d: string,
    b: Benefit,
  ): Promise<Slot> {
    // Com a extensão instalada, a busca sai pelo navegador de quem busca e poupa o nosso servidor.
    if (EXTENSION_PROVIDERS.has(provider) && (await detectExtension())) {
      try {
        return await searchWithExtension(provider, {
          origin: o,
          destination: d,
          date: day,
          benefit: b,
        });
      } catch {
        /* Se a extensão não conseguir, segue pela busca normal do site. */
      }
    }
    const body = {
      origin: o,
      destination: d,
      date: day,
      provider,
      benefit: b,
    };
    // Uma falha interna passageira do servidor some numa segunda tentativa.
    for (let attempt = 0; ; attempt++) {
      try {
        return await api<PublicSearchResult>(
          "/api/public/search",
          "POST",
          body,
        );
      } catch (e) {
        const message = e instanceof Error ? e.message : "Falha na consulta.";
        if (attempt === 0 && message.startsWith("Não foi possível concluir")) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          continue;
        }
        return { error: message };
      }
    }
  }

  function search(event?: FormEvent) {
    event?.preventDefault();
    return runSearch({
      origin,
      destination,
      date,
      mode,
      endDate,
      benefit,
      providers: active,
    });
  }

  async function runSearch(
    q: {
      origin: string;
      destination: string;
      date: string;
      mode: FlexMode;
      endDate: string;
      benefit: Benefit;
      providers: ProvedorId[];
    },
    options: { skipUrl?: boolean } = {},
  ) {
    setError("");
    if (q.origin === q.destination) {
      setError("Escolha origem e destino diferentes.");
      return;
    }
    if (
      q.benefit !== "any" &&
      q.origin.split("::")[1] === q.destination.split("::")[1]
    ) {
      setError("Para ID Jovem, selecione cidades em estados diferentes.");
      return;
    }
    if (!q.providers.length) {
      setError("Selecione ao menos uma fonte.");
      return;
    }
    const range = expandDates(q.date, q.mode, q.endDate, today());
    if (range.error || !range.dates.length) {
      setError(range.error || "Escolha uma data a partir de hoje.");
      return;
    }
    const dates = range.dates;
    const id = ++run.current;
    if (!options.skipUrl)
      try {
        window.history.replaceState(
          null,
          "",
          `/?${buildSearchQuery({ ...q, providers: q.providers })}`,
        );
      } catch {
        /* the search still runs */
      }
    setSearched({
      origin: q.origin,
      destination: q.destination,
      dates,
      benefit: q.benefit,
      providers: q.providers,
    });
    setOnlyDate("");
    setOnlyProvider("");
    setShown(20);
    setProgress(
      Object.fromEntries(
        q.providers.map((p) => [p, { loading: true, slots: {} }]),
      ),
    );
    setTimeout(
      () =>
        document
          .getElementById("resultados")
          ?.scrollIntoView({ behavior: "smooth", block: "start" }),
      50,
    );
    await Promise.all(
      q.providers.map(async (provider) => {
        // Guidance-only sources do not depend on the date: ask once.
        const days = PROVIDER_CAPABILITIES[provider].isManualGuidanceOnly
          ? dates.slice(0, 1)
          : dates;
        for (const day of days) {
          if (run.current !== id) return;
          const slot = await ask(
            provider,
            day,
            q.origin,
            q.destination,
            q.benefit,
          );
          if (run.current !== id) return;
          setProgress((p) => ({
            ...p,
            [provider]: {
              loading: true,
              slots: { ...p[provider]?.slots, [day]: slot },
            },
          }));
        }
        setProgress((p) => ({
          ...p,
          [provider]: { loading: false, slots: p[provider]?.slots || {} },
        }));
      }),
    );
    if (run.current === id) void loadStatus();
  }

  /** Repete só os dias que falharam ou ficaram em pausa de uma fonte. */
  async function retryProvider(provider: ProvedorId) {
    if (!searched) return;
    const id = run.current;
    const failed = Object.entries(progress[provider]?.slots || {})
      .filter(
        ([, slot]) =>
          !isResult(slot) ||
          slot.state === "failed" ||
          slot.state === "blocked",
      )
      .map(([day]) => day);
    if (!failed.length) return;
    setProgress((p) => ({
      ...p,
      [provider]: { loading: true, slots: p[provider]?.slots || {} },
    }));
    for (const day of failed) {
      const slot = await ask(
        provider,
        day,
        searched.origin,
        searched.destination,
        searched.benefit,
      );
      if (run.current !== id) return;
      setProgress((p) => ({
        ...p,
        [provider]: {
          loading: true,
          slots: { ...p[provider]?.slots, [day]: slot },
        },
      }));
    }
    setProgress((p) => ({
      ...p,
      [provider]: { loading: false, slots: p[provider]?.slots || {} },
    }));
  }

  /** Cria o alerta daqui mesmo; só sem conta nenhuma cai no formulário do painel. */
  async function saveAlert(
    key: string,
    config: {
      startDate: string;
      endDate: string;
      maxPrice: number;
      providers: string[];
    },
  ) {
    if (!searched) return;
    const full = {
      origin: searched.origin,
      destination: searched.destination,
      intervalMinutes: dailyCloud ? 1440 : 60,
      benefit: searched.benefit,
      ...config,
    };
    setAlertBusy(key);
    setAlertNote("");
    try {
      let me = await api<{ user: unknown }>("/api/account/me");
      if (
        !me.user &&
        (await detectExtension()) &&
        (await ensureDeviceSession())
      )
        me = await api<{ user: unknown }>("/api/account/me");
      if (!me.user) {
        try {
          sessionStorage.setItem("fastbus-monitor-draft", JSON.stringify(full));
        } catch {
          /* the dashboard still opens */
        }
        window.location.assign("/painel?criar-alerta=1");
        return;
      }
      await api("/api/monitors", "POST", full);
      setAlertNote(
        `Alerta criado: avisamos se aparecer até ${money(config.maxPrice)}.`,
      );
    } catch (e) {
      setAlertNote(
        e instanceof Error ? e.message : "Não foi possível criar o alerta.",
      );
    } finally {
      setAlertBusy("");
    }
  }
  function alertAll() {
    if (!searched) return;
    const providers = searched.providers.filter((p) =>
      supportsMonitoring(p, searched.benefit),
    );
    const typed = Number(alertPrice.replace(",", "."));
    void saveAlert("all", {
      startDate: searched.dates[0],
      endDate: searched.dates[searched.dates.length - 1],
      maxPrice:
        Number.isFinite(typed) && typed > 0
          ? Math.min(10000, typed)
          : cheapest
            ? Math.ceil(cheapest)
            : 150,
      providers: providers.length ? providers : ["Guanabara"],
    });
  }
  function alertTrip(t: SearchTrip) {
    if (!searched) return;
    void saveAlert(t.id, {
      startDate: t.date,
      endDate: t.date,
      maxPrice: Math.max(1, Math.floor(t.price - 1)),
      providers: [
        supportsMonitoring(t.provider, searched.benefit)
          ? t.provider
          : "Guanabara",
      ],
    });
  }

  async function copyLink() {
    if (!searched) return;
    const url = `${window.location.origin}/?${buildSearchQuery({
      origin: searched.origin,
      destination: searched.destination,
      date: searched.dates[0],
      mode: searched.dates.length > 1 ? "custom" : "0",
      endDate: searched.dates[searched.dates.length - 1],
      benefit: searched.benefit,
      providers: searched.providers,
    })}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: `Passagens ${cityLabel(searched.origin)} → ${cityLabel(searched.destination)}`,
          url,
        });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* cancelled share or blocked clipboard */
    }
  }

  async function verifyProviders() {
    setChecking(true);
    const day = addDays(today(), 7);
    await Promise.all(
      providerIds.map((p) =>
        ask(p, day, "Rio de Janeiro::RJ", "Sao Paulo::SP", "any"),
      ),
    );
    await loadStatus();
    setChecking(false);
  }

  const trips = useMemo(() => {
    const all: SearchTrip[] = [];
    for (const p of Object.values(progress))
      for (const slot of Object.values(p.slots))
        if (isResult(slot)) all.push(...slot.trips);
    return all
      .filter(
        (t) =>
          (!onlyProvider || t.provider === onlyProvider) &&
          (!onlyDate || t.date === onlyDate),
      )
      .sort((a, b) =>
        sort === "price"
          ? a.price - b.price
          : `${a.date} ${a.departure}`.localeCompare(
              `${b.date} ${b.departure}`,
            ),
      );
  }, [progress, sort, onlyProvider, onlyDate]);
  const everyTrip = useMemo(
    () =>
      Object.values(progress).flatMap((p) =>
        Object.values(p.slots).flatMap((s) => (isResult(s) ? s.trips : [])),
      ),
    [progress],
  );
  const cheapest = everyTrip.length
    ? Math.min(...everyTrip.map((t) => t.price))
    : null;
  const dayBest = useMemo(() => {
    const best: Record<string, number> = {};
    for (const t of everyTrip)
      best[t.date] = Math.min(best[t.date] ?? Infinity, t.price);
    return best;
  }, [everyTrip]);
  const cheapestDay = Object.entries(dayBest).sort((a, b) => a[1] - b[1])[0];
  const manualLinks = Object.entries(progress).flatMap(([id, p]) =>
    Object.values(p.slots).flatMap((s) =>
      isResult(s) &&
      (s.state === "manual" || s.state === "blocked") &&
      s.siteUrl
        ? [{ id, url: s.siteUrl }]
        : [],
    ),
  );

  const slotResults = Object.values(progress).flatMap((p) =>
    Object.values(p.slots).filter(isResult),
  );
  const references = [
    ...new Map(
      slotResults
        .filter((s) => s.state === "reference" && s.reference)
        .map((s) => [s.provider, s]),
    ).values(),
  ];
  const staleCount = slotResults.filter((s) => s.stale).length;
  const oldest = slotResults.length
    ? Math.min(...slotResults.map((s) => s.checkedAt))
    : null;

  const working = statuses.filter((s) => s.state === "working").length;
  const known = statuses.filter(
    (s) => s.state !== "unknown" && s.state !== "manual",
  ).length;

  return (
    <div className="hm">
      <header className="hm-header">
        <div className="hm-wrap hm-header-in">
          <a className="hm-brand" href="/" aria-label="FastBus início">
            <span className="hm-logo">
              <Bus size={22} />
            </span>
            <span>
              fast<b>bus</b>
            </span>
          </a>
          <nav className="hm-nav" aria-label="Principal">
            <a href="#buscar">Buscar</a>
            <a href="#provedores">Provedores</a>
            <ThemeToggle />
            <a className="hm-nav-cta" href="/painel">
              <UserRound size={16} /> Alertas e conta
            </a>
          </nav>
        </div>
      </header>

      <main>
        <section className="hm-hero" id="buscar">
          <ExtensionCard />
          <div className="hm-wrap">
            <p className="hm-eyebrow">Compare várias empresas de uma vez</p>
            <h1>
              Passagem de ônibus pelo <em>melhor preço</em>, sem criar conta.
            </h1>
            <p className="hm-lead">
              Escolha a rota e a data. O FastBus consulta as fontes ao vivo e
              mostra tudo em uma lista só. Para ser avisado quando o preço cair,
              crie um alerta depois.
            </p>

            <form className="hm-card" onSubmit={search}>
              <div className={`hm-grid ${mode === "custom" ? "custom" : ""}`}>
                <label className="hm-field">
                  <span>Origem</span>
                  <select
                    value={origin}
                    onChange={(e) => setOrigin(e.target.value)}
                  >
                    {cidadesSugeridas.map((c) => (
                      <option key={valorCidade(c)} value={valorCidade(c)}>
                        {cityLabel(valorCidade(c))}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="hm-swap"
                  onClick={swap}
                  aria-label="Inverter origem e destino"
                >
                  <ArrowLeftRight size={18} />
                </button>
                <label className="hm-field">
                  <span>Destino</span>
                  <select
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                  >
                    {cidadesSugeridas.map((c) => (
                      <option key={valorCidade(c)} value={valorCidade(c)}>
                        {cityLabel(valorCidade(c))}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="hm-field">
                  <span>Data da ida</span>
                  <input
                    type="date"
                    min={minDate || undefined}
                    value={date}
                    onChange={(e) => {
                      setDate(e.target.value);
                      if (endDate && endDate < e.target.value)
                        setEndDate(e.target.value);
                    }}
                    required
                  />
                </label>
                <label className="hm-field">
                  <span>Flexibilidade</span>
                  <select
                    value={mode}
                    onChange={(e) => {
                      const value = e.target.value as FlexMode;
                      setMode(value);
                      if (value === "custom")
                        setEndDate((d) => d || addDays(date, 1));
                    }}
                  >
                    {flexOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                {mode === "custom" && (
                  <label className="hm-field">
                    <span>Até (máx. 7 dias)</span>
                    <input
                      type="date"
                      min={date || minDate || undefined}
                      max={date ? addDays(date, 6) : undefined}
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      required
                    />
                  </label>
                )}
              </div>

              <div className="hm-row">
                <div
                  className="hm-seg"
                  role="radiogroup"
                  aria-label="Tipo de passagem"
                >
                  {(Object.keys(benefitLabels) as Benefit[]).map((b) => (
                    <button
                      type="button"
                      key={b}
                      role="radio"
                      aria-checked={benefit === b}
                      className={benefit === b ? "on" : ""}
                      onClick={() => changeBenefit(b)}
                    >
                      {benefitLabels[b]}
                    </button>
                  ))}
                </div>
                <button className="hm-go" type="submit" disabled={busy}>
                  {busy ? (
                    <Loader2 size={18} className="hm-spin" />
                  ) : (
                    <Search size={18} />
                  )}
                  {busy ? "Buscando…" : "Buscar passagens"}
                </button>
              </div>

              <fieldset className="hm-sources">
                <legend>Fontes consultadas</legend>
                <div className="hm-chips">
                  {providerIds.map((id) => {
                    const st = statusOf(id);
                    const ok = available(id);
                    const on = chosen.includes(id) && ok;
                    return (
                      <button
                        type="button"
                        key={id}
                        disabled={!ok}
                        aria-pressed={on}
                        className={`hm-chip ${on ? "on" : ""}`}
                        onClick={() => toggle(id)}
                        title={
                          ok
                            ? `${PROVIDER_CAPABILITIES[id].name}: ${st ? stateText[st.state] : "carregando"}`
                            : "Esta fonte não confirma ID Jovem automaticamente."
                        }
                      >
                        <i className={`hm-dot ${st?.state || "unknown"}`} />
                        {PROVIDER_CAPABILITIES[id].name}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
              {benefit !== "any" && (
                <p className="hm-note">
                  <Info size={15} /> ID Jovem depende das vagas da cota. Só
                  mostramos ofertas em que a fonte confirma benefício, vagas e
                  preço. Confira as regras na emissão.
                </p>
              )}
              {error && (
                <p className="hm-error" role="alert">
                  <TriangleAlert size={16} /> {error}
                </p>
              )}
            </form>
          </div>
        </section>

        {searched && (
          <section className="hm-results" id="resultados" aria-live="polite">
            <div className="hm-wrap">
              <div className="hm-results-head">
                <div>
                  <h2>
                    {cityLabel(searched.origin)} →{" "}
                    {cityLabel(searched.destination)}
                  </h2>
                  <p>
                    {searched.dates.length === 1
                      ? dayLabel(searched.dates[0])
                      : `${dayLabel(searched.dates[0])} a ${dayLabel(searched.dates[searched.dates.length - 1])}`}{" "}
                    · {benefitLabels[searched.benefit]}
                    {oldest && !busy ? ` · consultado ${ago(oldest)}` : ""}
                  </p>
                </div>
                {cheapest !== null && (
                  <div className="hm-best">
                    <span>Menor preço</span>
                    <strong>{money(cheapest)}</strong>
                  </div>
                )}
                <button
                  type="button"
                  className="hm-share"
                  onClick={() => void copyLink()}
                >
                  <Share2 size={16} />{" "}
                  {copied ? "Link copiado!" : "Compartilhar"}
                </button>
              </div>

              {searched.dates.length > 1 && (
                <div
                  className="hm-days"
                  role="group"
                  aria-label="Menor preço por dia"
                >
                  {searched.dates.map((d) => {
                    const price = dayBest[d];
                    const isBest = cheapestDay?.[0] === d;
                    return (
                      <button
                        type="button"
                        key={d}
                        aria-pressed={onlyDate === d}
                        className={`hm-day ${isBest ? "best" : ""} ${onlyDate === d ? "on" : ""}`}
                        onClick={() => setOnlyDate(onlyDate === d ? "" : d)}
                      >
                        <span>{dayLabel(d)}</span>
                        <b>
                          {price !== undefined
                            ? money(price)
                            : busy
                              ? "…"
                              : "—"}
                        </b>
                        {isBest && <small>mais barato</small>}
                      </button>
                    );
                  })}
                </div>
              )}

              <ul className="hm-runs">
                {searched.providers.map((p) => {
                  const entry = progress[p];
                  const slots = Object.values(entry?.slots || {});
                  const finished = !entry?.loading;
                  const trouble = slots.find(
                    (s) =>
                      !isResult(s) ||
                      s.state === "failed" ||
                      s.state === "blocked",
                  );
                  const best =
                    slots.find(isResult) &&
                    slots
                      .filter(isResult)
                      .sort((a, b) => b.trips.length - a.trips.length)[0];
                  const summary =
                    entry?.loading && !slots.length
                      ? { tone: "load", text: "Consultando…" }
                      : slotSummary(
                          slots.filter(isResult).find((s) => s.trips.length) ||
                            trouble ||
                            best ||
                            slots[0],
                        );
                  const total = slots
                    .filter(isResult)
                    .reduce((n, s) => n + s.trips.length, 0);
                  return (
                    <li key={p} className={`hm-run ${summary.tone}`}>
                      <span className="hm-run-ic">
                        {entry?.loading ? (
                          <Loader2 size={16} className="hm-spin" />
                        ) : summary.tone === "ok" ? (
                          <CheckCircle2 size={16} />
                        ) : summary.tone === "bad" ||
                          summary.tone === "warn" ? (
                          <ShieldAlert size={16} />
                        ) : (
                          <CircleSlash size={16} />
                        )}
                      </span>
                      <span>
                        <b>{PROVIDER_CAPABILITIES[p].name}</b>
                        <small>
                          {finished && total
                            ? `${total} ${total === 1 ? "opção" : "opções"}`
                            : summary.text}
                        </small>
                        {finished && trouble && (
                          <button
                            type="button"
                            className="hm-retry"
                            onClick={() => void retryProvider(p)}
                          >
                            Tentar de novo
                          </button>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>

              {references.map((r) => (
                <p className="hm-note hm-ref" key={r.provider}>
                  <Info size={15} />
                  <span>
                    <b>{PROVIDER_CAPABILITIES[r.provider].name}</b> não permite
                    consulta automática de horários. Menor preço listado para a
                    rota: <b>{money(r.reference!.lowPriceMinor / 100)}</b>
                    {r.reference!.offers
                      ? ` · ${r.reference!.offers} ofertas`
                      : ""}
                    {r.reference!.duration
                      ? ` · duração média ${r.reference!.duration}`
                      : ""}
                    . Veja datas e horários{" "}
                    <a
                      href={r.reference!.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      no site
                    </a>
                    .
                  </span>
                </p>
              ))}
              {staleCount > 0 && (
                <p className="hm-note">
                  <TriangleAlert size={15} />
                  <span>
                    {staleCount === 1
                      ? "Uma consulta"
                      : `${staleCount} consultas`}{" "}
                    não respondeu agora; mostramos a última resposta válida.
                    Confira o preço na fonte.
                  </span>
                </p>
              )}

              {manualLinks.length > 0 && (
                <p className="hm-note">
                  <Info size={15} />
                  <span>
                    Estas fontes não entregam preços ao FastBus agora. Consulte
                    direto:{" "}
                    {manualLinks.map((l, i) => (
                      <span key={l.id}>
                        {i > 0 ? ", " : ""}
                        <a
                          href={l.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {PROVIDER_CAPABILITIES[l.id as ProvedorId].name}
                        </a>
                      </span>
                    ))}
                    .
                  </span>
                </p>
              )}

              {everyTrip.length > 0 && (
                <div className="hm-toolbar">
                  <div
                    className="hm-seg small"
                    role="radiogroup"
                    aria-label="Ordenar"
                  >
                    {(
                      [
                        ["price", "Menor preço"],
                        ["time", "Horário"],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        type="button"
                        key={k}
                        role="radio"
                        aria-checked={sort === k}
                        className={sort === k ? "on" : ""}
                        onClick={() => setSort(k)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <select
                    aria-label="Filtrar por fonte"
                    value={onlyProvider}
                    onChange={(e) => setOnlyProvider(e.target.value)}
                  >
                    <option value="">Todas as fontes</option>
                    {[...new Set(everyTrip.map((t) => t.provider))].map((p) => (
                      <option key={p} value={p}>
                        {PROVIDER_CAPABILITIES[p].name}
                      </option>
                    ))}
                  </select>
                  {searched.dates.length > 1 && (
                    <select
                      aria-label="Filtrar por dia"
                      value={onlyDate}
                      onChange={(e) => setOnlyDate(e.target.value)}
                    >
                      <option value="">Todos os dias</option>
                      {searched.dates.map((d) => (
                        <option key={d} value={d}>
                          {dayLabel(d)}
                        </option>
                      ))}
                    </select>
                  )}
                  <span className="hm-count">
                    {trips.length} {trips.length === 1 ? "viagem" : "viagens"}
                  </span>
                </div>
              )}

              <ul className="hm-trips">
                {trips.slice(0, shown).map((t) => (
                  <li key={t.id} className="hm-trip">
                    <div className="hm-when">
                      <strong>{t.departure || "--:--"}</strong>
                      <span>{t.arrival ? `→ ${t.arrival}` : ""}</span>
                      {searched.dates.length > 1 && (
                        <small>{dayLabel(t.date)}</small>
                      )}
                    </div>
                    <div className="hm-what">
                      <b>{t.company}</b>
                      <span>
                        {[t.cabin, t.duration].filter(Boolean).join(" · ") ||
                          "Serviço não informado"}
                      </span>
                      <span className="hm-tags">
                        <em>{PROVIDER_CAPABILITIES[t.provider].name}</em>
                        {t.benefit !== "nenhuma" && (
                          <em className="gift">
                            <Ticket size={12} />{" "}
                            {t.benefit === "id_jovem_100"
                              ? "ID Jovem 100%"
                              : "ID Jovem 50%"}
                            {t.seats ? ` · ${t.seats} vagas` : ""}
                          </em>
                        )}
                      </span>
                    </div>
                    <div className="hm-buy">
                      <strong>{money(t.price)}</strong>
                      <a href={t.url} target="_blank" rel="noopener noreferrer">
                        Ver na fonte <ExternalLink size={14} />
                      </a>
                      <button
                        type="button"
                        className="hm-trip-alert"
                        disabled={!!alertBusy}
                        onClick={() => alertTrip(t)}
                      >
                        <Bell size={13} /> Avisar se baixar de{" "}
                        {money(Math.max(1, Math.floor(t.price - 1)))}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              {trips.length > shown && (
                <button
                  type="button"
                  className="hm-more"
                  onClick={() => setShown((n) => n + 20)}
                >
                  Mostrar mais {Math.min(20, trips.length - shown)} de{" "}
                  {trips.length - shown} restantes
                </button>
              )}

              {!busy && everyTrip.length === 0 && (
                <div className="hm-empty">
                  <CircleSlash size={26} />
                  <h3>Nenhuma passagem encontrada agora</h3>
                  <p>
                    Tente outra data ou marque mais fontes. Você também pode
                    criar um alerta para ser avisado quando aparecer.
                  </p>
                </div>
              )}

              {!busy && (
                <div className="hm-alert">
                  <Bell size={22} />
                  <div>
                    <b>Quer ser avisado quando o preço cair?</b>
                    <p>
                      Salve esta busca como alerta. Você recebe no WhatsApp e
                      não precisa ficar procurando. Pede conta só neste passo.
                    </p>
                  </div>
                  <label className="hm-alert-price">
                    Avisar até R$
                    <input
                      inputMode="decimal"
                      value={alertPrice}
                      placeholder={
                        cheapest ? String(Math.ceil(cheapest)) : "150"
                      }
                      onChange={(event) => setAlertPrice(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={alertAll}
                    disabled={!!alertBusy}
                  >
                    {alertBusy === "all" ? "Criando…" : "Criar alerta"}
                  </button>
                  {alertNote && (
                    <p className="hm-alert-note" role="status">
                      {alertNote} <a href="/painel">Ver meus alertas</a>
                    </p>
                  )}
                </div>
              )}
              <p className="hm-fine">
                Preços e vagas vêm das próprias fontes e podem mudar. Confirme
                taxas e valor final no site de emissão.
              </p>
            </div>
          </section>
        )}

        <section className="hm-status" id="provedores">
          <div className="hm-wrap">
            <div className="hm-status-head">
              <div>
                <h2>Quais fontes estão funcionando</h2>
                <p>
                  {known
                    ? `${working} de ${known} fontes verificadas respondem direito agora.`
                    : "Ainda não há verificação recente. Use o botão para testar."}{" "}
                  O estado vem das consultas reais das últimas 24 horas.
                </p>
              </div>
              <button
                type="button"
                className="hm-ghost"
                onClick={() => void verifyProviders()}
                disabled={checking}
              >
                <RefreshCw size={16} className={checking ? "hm-spin" : ""} />
                {checking ? "Testando…" : "Testar agora"}
              </button>
            </div>
            <ul className="hm-providers">
              {(statuses.length
                ? statuses
                : providerIds.map((id) => ({
                    id,
                    name: PROVIDER_CAPABILITIES[id].name,
                    state: "unknown" as const,
                    label: "Carregando",
                    description: PROVIDER_CAPABILITIES[id].description,
                    lastOkAt: null,
                    lastFailAt: null,
                    blockedUntil: null,
                    okCount: 0,
                    failCount: 0,
                  }))
              ).map((s) => (
                <li key={s.id} className={`hm-prov ${s.state}`}>
                  <div className="hm-prov-top">
                    <b>{s.name}</b>
                    <span className={`hm-badge ${s.state}`}>
                      <i className={`hm-dot ${s.state}`} />
                      {stateText[s.state]}
                    </span>
                  </div>
                  <p>{s.description}</p>
                  <small>
                    {s.state === "blocked" && s.blockedUntil
                      ? `Em pausa até ${clock(s.blockedUntil)} para não sobrecarregar a fonte.`
                      : s.lastOkAt
                        ? `Última resposta válida ${ago(s.lastOkAt)}.`
                        : s.lastFailAt
                          ? `Última falha ${ago(s.lastFailAt)}.`
                          : s.state === "manual"
                            ? "Abre o site oficial já com a rota."
                            : "Sem consulta nas últimas 24 h."}
                  </small>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>
      <footer className="hm-footer">
        <div className="hm-wrap">
          FastBus compara ofertas públicas e não vende passagens. A compra é
          feita no site de cada empresa.
        </div>
      </footer>
    </div>
  );
}
