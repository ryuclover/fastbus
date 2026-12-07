# Extensão "FastBus: buscar com meu navegador"

A extensão opcional (Chrome/Edge, Manifest V3) faz as consultas pelo navegador e pela conexão de quem a
instalou, e só quando essa pessoa busca no FastBus. Serve para **todas as fontes que consultam um servidor**:
ClickBus, Buser, Guanabara, Embarca e Águia Branca. Gontijo e Mobifácil só orientam o usuário (não há
inventário a consultar), então seguem iguais. Quem tem a extensão não vê o card de convite.

Ganho para o servidor: nenhuma chamada às empresas sai do datacenter (menos risco de bloqueio, menos tempo de
função e nada de pausas por fonte causadas por esse visitante). O servidor continua interpretando as respostas.

## Fontes comuns (Buser, Guanabara, Embarca, Águia Branca)

O servidor roda o **mesmo leitor de sempre**, mas cada chamada HTTP dele é respondida a partir de um mapa de
respostas (`remote-transport.ts`, plugado em `monitoredFetch`). Se falta uma resposta, o servidor anota a chamada,
para e devolve `{ fetch: [...] }`. A página pede à extensão (ação `fetch`), junta as respostas e repete, até
vir o resultado (no máximo 7 rodadas; a Guanabara usa 2 ou 3). Sem pausas artificiais e sem rotação de candidatos
entre rodadas, para o pedido ser sempre o mesmo. A extensão só baixa URLs `https` dos hosts da lista, só GET/POST,
sem cookies do usuário, e ajusta `Referer`/`Origin` por regra temporária (declarativeNetRequest).

## ClickBus

1. A página do FastBus detecta a extensão (`src/lib/client/extension-bridge.ts`) e, para a ClickBus, pede a ela a lista de viagens.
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
- Respostas de bloqueio (403/429/503) viram pausa só para quem buscou: nada é gravado em `provider_health`.
- A extensão só tem permissão para os hosts das cinco fontes e só aceita pedidos de abas do FastBus
  (`fastbus-five.vercel.app`, `localhost:3000` e `localhost:3100`). Não lê cookies, senhas, histórico nem outras abas.
- Se a ClickBus mostrar desafio, bloqueio ou 403/429/503, a leitura para e o site volta ao caminho normal.

## Empacotar e testar

- `node scripts/build/pack-extension.mjs` gera `public/fastbus-extensao.zip` (roda sozinho no `prebuild`).
- Código em `extension/fastbus-clickbus/`. Para testar à mão: `chrome://extensions` → Modo do desenvolvedor → Carregar sem compactação.
- O Chrome da Google (137+) ignora `--load-extension`; para testes automatizados use o Chromium do Playwright.
- Para outro domínio do site, inclua-o em `content_scripts[0].matches` no `manifest.json`.

## Entrar sem senha (a extensão é o login)

Na instalação a extensão cria um par de chaves ECDSA P-256 (`device.js`). A chave privada é **não exportável**:
fica no IndexedDB da extensão e nunca chega à página do site. O servidor guarda só a chave pública (`devices`).

1. A página pede um desafio (`POST /api/extension/challenge`, uso único, vale 2 minutos).
2. A extensão assina o desafio (ação `login`) e a página envia a prova a `POST /api/extension/login`.
3. Sem sessão aberta, o servidor abre a conta deste navegador (criada na primeira vez, sem e-mail nem senha, e só se
   `FASTBUS_ALLOW_REGISTRATION=true`). Com uma conta já aberta (e-mail e senha), o navegador é **ligado a ela**, para os
   avisos dos alertas dessa conta chegarem nele; a conta que só existia para o navegador é apagada se estiver vazia.

Contas de navegador não têm senha: o painel esconde "Alterar senha" e a exclusão não pede senha. Perder o perfil do
navegador (ou reinstalar a extensão) perde o acesso a essa conta; quem quiser portabilidade deve entrar com e-mail
e senha e abrir o painel com a extensão para ligar o navegador.

## Avisos do navegador

A cada 15 minutos (`chrome.alarms`) a extensão chama `GET /api/extension/inbox?after=<cursor>`, assinando o pedido com
a chave do dispositivo (válido por 1 minuto, sem cookie), e mostra uma notificação para cada alerta novo da conta.
O clique abre a oferta. O servidor usa os mesmos alertas que alimentam WhatsApp e e-mail (`alerts`), então o critério
de "apareceu a passagem" é o mesmo; só entram alertas ainda válidos. A frequência com que os alertas **nascem**
continua sendo a do monitoramento do servidor.

## Busca automática no computador (v1.3.0)

A extensão pode procurar sozinha os alertas da conta, pela conexão da pessoa, no intervalo que ela
escolher (15 min a 24 h, consultas por rodada, horário de silêncio). Configura-se no ícone da
extensão ou no card "Avisos no navegador" do painel (ações `watch-get`/`watch-set`/`watch-run`).

Cada rodada (alarme `fastbus-watch`): `POST /api/extension/watch` assinado com a chave do aparelho.
Sem corpo, o servidor escolhe a próxima combinação rota/data/fonte do alerta (mesma rotação do
agendador) e devolve `{task}` ou `{idle}`. Com `task`, a extensão busca o que o servidor pedir
(`fetch`/`need`, como na busca manual) e o servidor interpreta, grava o aviso (mesma tabela
`alerts`, com a mesma deduplicação) e responde `{done, found, blocked, retryAt}`. Bloqueio da fonte
pausa as rodadas até `retryAt`. Depois da rodada a caixa de avisos é lida e a notificação aparece.
O navegador precisa estar aberto; nada disso exige senha nem expõe a chave do aparelho.
