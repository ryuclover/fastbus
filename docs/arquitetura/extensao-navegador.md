# Extensão "FastBus: buscar com meu navegador"

A ClickBus recusa consultas automáticas vindas do servidor (assinatura e Cloudflare). A extensão opcional
(Chrome/Edge, Manifest V3) faz a busca pelo navegador e pela conexão de quem a instalou, e só quando essa
pessoa busca no FastBus.

## Fluxo

1. A página do FastBus detecta a extensão (`src/lib/extension-bridge.ts`) e, para a ClickBus, pede a ela a lista de viagens.
2. A extensão abre a página oficial de resultados numa aba em segundo plano e **observa** a resposta de
   `bff.clickbus.com/web/api/v*/trips` que a própria ClickBus carrega (`capture-main.js`). Não assina nem forja pedidos.
3. A página envia essa lista a `POST /api/public/browser-search`. O servidor reaproveita `converterTripsClickBus`
   (os mesmos leitores testados do worker) e responde com as viagens ou, para ID Jovem, com os `tripId` cujas páginas
   precisam ser lidas (até 6, com intervalo de 3 a 7 s).
4. A extensão lê essas páginas (só os blocos `<script>` com `discounts`, para o envio ser pequeno) e a página repete o
   passo 3 com elas. O servidor devolve as ofertas com as cotas de 100% e 50%.

Se a extensão falhar, a busca segue pelo caminho normal do site.

## Limites e segurança

- O resultado volta só para quem pediu. **Nunca entra no cache compartilhado**, então ninguém consegue publicar preços falsos por aqui.
- Limite de 40 consultas por 10 minutos por IP, corpo de até 3,5 MB, no máximo 1000 viagens e 600 KB por página.
- A extensão só tem permissão para `www.clickbus.com.br` e `bff.clickbus.com`, e só aceita pedidos de abas do FastBus
  (`fastbus-five.vercel.app`, `localhost:3000` e `localhost:3100`). Não lê cookies, senhas, histórico nem outras abas.
- Se a ClickBus mostrar desafio, bloqueio ou 403/429/503, a leitura para e o site volta ao caminho normal.

## Empacotar e testar

- `node scripts/pack-extension.mjs` gera `public/fastbus-extensao.zip` (roda sozinho no `prebuild`).
- Código em `extension/fastbus-clickbus/`. Para testar à mão: `chrome://extensions` → Modo do desenvolvedor → Carregar sem compactação.
- O Chrome da Google (137+) ignora `--load-extension`; para testes automatizados use o Chromium do Playwright.
- Para outro domínio do site, inclua-o em `content_scripts[0].matches` no `manifest.json`.
