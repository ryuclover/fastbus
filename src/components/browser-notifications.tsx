"use client";
import { BellRing, Download } from "lucide-react";
import { useExtension } from "@/lib/extension-bridge";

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
        <p className="fb-fine">
          Ativos. Quando aparecer uma passagem para os seus alertas, o navegador
          mostra uma notificação com o botão para abrir a oferta, mesmo com o
          FastBus fechado. A extensão confere a cada 15 minutos.
        </p>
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
