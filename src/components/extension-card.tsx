"use client";
import { CheckCircle2, Download, Puzzle } from "lucide-react";
import { useExtension } from "@/lib/extension-bridge";

/** Convite para instalar a extensão que busca a ClickBus pela conexão do próprio visitante. */
export function ExtensionCard() {
  const version = useExtension();
  return (
    <aside className="hm-ext" id="extensao" aria-labelledby="hm-ext-title">
      <div className="hm-wrap">
        <div className="hm-ext-card">
          <div className="hm-ext-head">
            <span className="hm-ext-icon" aria-hidden="true">
              {version ? <CheckCircle2 size={20} /> : <Puzzle size={20} />}
            </span>
            <h2 id="hm-ext-title">
              {version
                ? "Extensão ativa"
                : "Alguns provedores só funcionam com a extensão. Deseja baixar?"}
            </h2>
          </div>
          {!version && (
            <a
              className="hm-ext-download"
              href="/fastbus-extensao.zip"
              download
            >
              <Download size={16} aria-hidden="true" /> Baixar extensão
            </a>
          )}
          <p>
            {version
              ? `Versão ${version}. Quando você busca, a ClickBus é consultada pelo seu navegador e o resultado aparece só para você.`
              : "A ClickBus recusa consultas feitas pelo nosso servidor. Com a extensão (Chrome ou Edge), a busca sai do seu computador, pelo seu IP, e você vê horários, preços e vagas de ID Jovem. Ela só atua no FastBus e na ClickBus, quando você busca, e não lê senhas, histórico nem outras abas."}
          </p>
          {!version && (
            <details className="hm-ext-how">
              <summary>Como instalar</summary>
              <ol className="hm-ext-steps">
                <li>Baixe o arquivo e extraia o ZIP em uma pasta.</li>
                <li>
                  Abra <b>chrome://extensions</b> (ou edge://extensions) e ligue
                  o <b>Modo do desenvolvedor</b>.
                </li>
                <li>
                  Clique em <b>Carregar sem compactação</b>, escolha a pasta
                  extraída e recarregue esta página.
                </li>
              </ol>
            </details>
          )}
        </div>
      </div>
    </aside>
  );
}
