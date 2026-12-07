"use client";
import { Download, Puzzle } from "lucide-react";
import { useExtension } from "@/lib/client/extension-bridge";

const WHY =
  "Algumas empresas, como a ClickBus, recusam consultas feitas pelo nosso servidor. Com a extensão (Chrome ou Edge), a busca sai do seu computador, pelo seu IP: você vê horários, preços e vagas de ID Jovem, e o site responde mais rápido. Ela também entra no FastBus por você, sem senha, e avisa no navegador quando aparecer a passagem que você pediu. Só atua no FastBus e nas empresas consultadas, quando você busca, e não lê senhas, histórico nem outras abas.";

/** Convite para instalar a extensão que busca nas empresas pela conexão do próprio visitante. */
export function ExtensionCard() {
  const { version, checked } = useExtension();
  // Quem já tem a extensão não precisa do convite; esperamos a verificação para não piscar.
  if (!checked || version) return null;
  return (
    <aside className="hm-ext" id="extensao" aria-labelledby="hm-ext-title">
      <div className="hm-wrap">
        <div className="hm-ext-card">
          <div className="hm-ext-head">
            <span className="hm-ext-icon" aria-hidden="true">
              <Puzzle size={20} />
            </span>
            <h2 id="hm-ext-title">
              Alguns provedores só funcionam com a extensão. Deseja baixar?
            </h2>
          </div>
          <a className="hm-ext-download" href="/fastbus-extensao.zip" download>
            <Download size={16} aria-hidden="true" /> Baixar extensão
          </a>
          <p className="hm-ext-wide">{WHY}</p>
          <details className="hm-ext-why">
            <summary>Por que instalar?</summary>
            <p>{WHY}</p>
          </details>
          <details className="hm-ext-how">
            <summary>Como instalar</summary>
            <ol className="hm-ext-steps">
              <li>Baixe o arquivo e extraia o ZIP em uma pasta.</li>
              <li>
                Abra <b>chrome://extensions</b> (ou edge://extensions) e ligue o{" "}
                <b>Modo do desenvolvedor</b>.
              </li>
              <li>
                Clique em <b>Carregar sem compactação</b>, escolha a pasta
                extraída e recarregue esta página.
              </li>
            </ol>
          </details>
        </div>
      </div>
    </aside>
  );
}
