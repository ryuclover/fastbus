"use client";
import { CheckCircle2, Download, Puzzle } from "lucide-react";
import { useExtension } from "@/lib/extension-bridge";

/** Convite para instalar a extensão que busca a ClickBus pela conexão do próprio visitante. */
export function ExtensionCard() {
  const version = useExtension();
  return (
    <section className="hm-ext" id="extensao" aria-labelledby="hm-ext-title">
      <div className="hm-wrap">
        <div className="hm-ext-card">
          <span className="hm-ext-icon" aria-hidden="true">
            {version ? <CheckCircle2 size={22} /> : <Puzzle size={22} />}
          </span>
          <div className="hm-ext-body">
            <h2 id="hm-ext-title">
              {version
                ? "Extensão ativa: a ClickBus agora é buscada pelo seu navegador"
                : "Ver horários e vagas da ClickBus pela sua conexão"}
            </h2>
            <p>
              {version
                ? `Versão ${version}. Quando você busca, a ClickBus é consultada pelo seu navegador e o resultado aparece só para você.`
                : "A ClickBus não responde bem a consultas feitas pelo nosso servidor. Com esta extensão opcional para Chrome ou Edge, a busca sai do seu computador, com o seu IP, e você vê horários, preços e vagas de ID Jovem na própria lista."}
            </p>
            {!version && (
              <>
                <ol className="hm-ext-steps">
                  <li>Baixe o arquivo e extraia o ZIP em uma pasta.</li>
                  <li>
                    Abra <b>chrome://extensions</b> (ou edge://extensions) e
                    ligue o <b>Modo do desenvolvedor</b>.
                  </li>
                  <li>
                    Clique em <b>Carregar sem compactação</b> e escolha a pasta
                    extraída. Depois, recarregue esta página.
                  </li>
                </ol>
                <small>
                  Ela só atua no FastBus e na ClickBus, só quando você busca, e
                  não lê senhas, histórico nem outras abas. O código está no
                  repositório do projeto.
                </small>
              </>
            )}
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
        </div>
      </div>
    </section>
  );
}
