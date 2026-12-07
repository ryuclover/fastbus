"use client";
import { BellRing, Download } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { askExtension, useExtension } from "@/lib/client/extension-bridge";

type WatchView = {
  settings: { enabled: boolean; intervalMinutes: number; perRun: number };
  state: { lastRunAt?: number; message?: string; running?: boolean };
  nextRunAt: number | null;
};
const INTERVALS = [
  [15, "15 minutos"],
  [30, "30 minutos"],
  [60, "1 hora"],
  [120, "2 horas"],
  [240, "4 horas"],
  [360, "6 horas"],
  [720, "12 horas"],
  [1440, "24 horas"],
] as const;

/** Liga e ajusta a busca automática feita pela extensão, no computador da pessoa. */
function WatchControls() {
  const [view, setView] = useState<WatchView | null>(null);
  const load = useCallback(
    () =>
      askExtension<WatchView>("watch-get", {}, 5000)
        .then(setView)
        .catch(() => undefined),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);
  // Extensões 1.2 ou mais antigas não conhecem a busca automática.
  if (!view?.settings) return null;
  const change = (patch: Record<string, unknown>) =>
    askExtension<WatchView>("watch-set", patch, 5000)
      .then(setView)
      .catch(() => undefined);
  const when = (time: number) =>
    new Date(time).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  return (
    <div className="fb-watch">
      <label>
        <input
          type="checkbox"
          checked={view.settings.enabled}
          onChange={(event) => change({ enabled: event.target.checked })}
        />{" "}
        Procurar meus alertas sozinha neste computador
      </label>
      {view.settings.enabled ? (
        <>
          <label>
            Procurar a cada{" "}
            <select
              value={view.settings.intervalMinutes}
              onChange={(event) =>
                change({ intervalMinutes: Number(event.target.value) })
              }
            >
              {INTERVALS.some(
                ([m]) => m === view.settings.intervalMinutes,
              ) ? null : (
                <option value={view.settings.intervalMinutes}>
                  {view.settings.intervalMinutes} minutos
                </option>
              )}
              {INTERVALS.map(([minutes, label]) => (
                <option key={minutes} value={minutes}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p className="fb-fine">
            {view.state.lastRunAt
              ? `Última rodada: ${when(view.state.lastRunAt)}. ${view.state.message ?? ""}`
              : "Ainda não procurou."}
            {view.nextRunAt ? ` Próxima: ${when(view.nextRunAt)}.` : ""} O
            navegador precisa estar aberto. Horário de silêncio e mais opções
            ficam no ícone da extensão.
          </p>
        </>
      ) : (
        <p className="fb-fine">
          A extensão consulta os seus alertas pela sua conexão, no intervalo que
          você escolher, e avisa quando aparecer a passagem.
        </p>
      )}
    </div>
  );
}

/** Mostra se os avisos do navegador estão ligados (extensão instalada) ou como ligá-los. */
export function BrowserNotifications() {
  const { version, checked } = useExtension();
  if (!checked) return null;
  return (
    <section className="fb-panel fb-browser-notify">
      <h3>
        <BellRing size={17} aria-hidden="true" /> Avisos no navegador
      </h3>
      {version ? (
        <>
          <p className="fb-fine">
            Ativos. Quando aparecer uma passagem para os seus alertas, o
            navegador mostra uma notificação com o botão para abrir a oferta,
            mesmo com o FastBus fechado. A extensão confere a cada 15 minutos.
          </p>
          <WatchControls />
        </>
      ) : (
        <>
          <p className="fb-fine">
            Instale a extensão para receber uma notificação do navegador quando
            aparecer a passagem que você pediu. Ela também entra no FastBus por
            você, sem senha.
          </p>
          <a className="fb-secondary" href="/fastbus-extensao.zip" download>
            <Download size={15} aria-hidden="true" /> Baixar extensão
          </a>
        </>
      )}
    </section>
  );
}

/** Na tela de login: quem ainda não tem a extensão fica sabendo que ela entra sem senha. */
export function ExtensionLoginHint() {
  const { version, checked } = useExtension();
  if (!checked || version) return null;
  return (
    <p className="fb-fine">
      <span>
        Prefere não usar senha?{" "}
        <a href="/fastbus-extensao.zip" download>
          Instale a extensão
        </a>{" "}
        e o FastBus entra sozinho neste navegador, com avisos de passagem.
      </span>
    </p>
  );
}
