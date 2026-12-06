# FastBus

[![CI](https://github.com/ryuclover/fastbus/actions/workflows/ci.yml/badge.svg)](https://github.com/ryuclover/fastbus/actions/workflows/ci.yml)
[![Disponibilidade](https://github.com/ryuclover/fastbus/actions/workflows/uptime.yml/badge.svg)](https://github.com/ryuclover/fastbus/actions/workflows/uptime.yml)

Compare passagens de ônibus em várias empresas de uma vez, **sem criar conta**, e receba um aviso quando o preço cair.

**[Abrir o FastBus](https://fastbus-five.vercel.app)** · [Painel de alertas](https://fastbus-five.vercel.app/painel) · [Documentação](docs/README.md)

![Busca do FastBus com resultados de várias empresas](docs/screenshots/fastbus-resultados.png)

<p>
  <img src="docs/screenshots/fastbus-home.png" alt="Página inicial" width="62%">
  <img src="docs/screenshots/fastbus-home-mobile.png" alt="Página inicial no celular" width="22%">
</p>

## O que faz

- **Busca sem conta.** Escolha rota, data (ou um período de até 7 dias) e se quer passagem comum ou ID Jovem. Cada fonte responde por conta própria, então uma fonte lenta ou bloqueada não atrasa as outras.
- **Status dos provedores à vista.** A página mostra quais fontes estão funcionando, instáveis, em pausa ou só com orientação, calculado a partir de consultas reais das últimas 24 horas.
- **Alertas.** Salve a busca como monitoramento e receba o aviso por **WhatsApp** ou **e-mail** quando surgir uma oferta dentro do seu teto de preço.
- **Cuidado com as fontes.** Cache, limites por IP, pausas automáticas e nenhuma tentativa de burlar CAPTCHA ou bloqueio. Quando uma fonte não responde, a tela mostra a última resposta válida, claramente marcada.

## Fontes

Estado em 05/12/2026. Ele muda com o tempo; o painel da página mostra o estado atual.

| Fonte | Situação |
|---|---|
| Buser | Funciona (preço, horário, operadora real) |
| Embarca | Funciona (ID Jovem não verificável) |
| Águia Branca | Funciona (ID Jovem só orientativo) |
| Guanabara | Funciona para viagens diretas; ID Jovem quando há vaga |
| Mobifácil | Só orientação (link oficial da rota); a Cloudflare bloqueia consulta automática. `MOBIFACIL_LIVE=true` reativa a consulta real |
| ClickBus | Só orientação: não consultamos horários; mostramos o menor preço listado para a rota e o link oficial |
| Gontijo | Só orientação (busca protegida por CAPTCHA); abre o portal com a rota |

Detalhes e histórico em [docs/provedores/](docs/provedores/resultados.md). Ideias de integrações legítimas (afiliados, APIs de parceiros, dados abertos) em [docs/provedores/ideias-de-integracao.md](docs/provedores/ideias-de-integracao.md).

## Começar

Requisitos: Node.js 22.17 ou superior.

```sh
npm ci
npm run setup    # cria .env.local com uma chave aleatória
npm run dev      # http://localhost:3000
```

A busca pública funciona logo de cara. Para alertas, rode o worker em outro terminal (`npm run worker`), crie uma conta em `/painel` e, se quiser WhatsApp, pareie o remetente pela administração. Passo a passo completo no [guia de operação](docs/guia-de-operacao.md). As variáveis de ambiente estão em [.env.example](.env.example).

## Como é organizado

```
src/app/            páginas (/ busca pública, /painel alertas e conta, /admin) e rotas de API
src/components/     componentes React
src/lib/scrapers/   um adaptador por provedor
src/lib/monitoring/ busca pública, monitoramento, alertas, e-mail, WhatsApp, saúde das fontes
src/lib/server/     banco (SQLite local, Turso na nuvem), criptografia, HTTP, jobs
tests/              testes e fixtures
scripts/            worker, administração, build e verificações (veja scripts/README.md)
docs/               documentação
.github/            CI, monitor de disponibilidade, modelos de issue/PR, CONTRIBUTING e SECURITY
```

## Publicação

Roda na Vercel com Turso (banco), Vercel Blob (backup da sessão do WhatsApp) e dois crons diários: um de monitoramento e outro de pré-aquecimento do cache. Em um servidor próprio, use SQLite e o worker contínuo. Detalhes em [docs/arquitetura/vercel.md](docs/arquitetura/vercel.md).

## Qualidade

```sh
npm run typecheck
npm test
npm run build
npm run test:e2e   # ponta a ponta contra o build, com banco temporário
```

O CI roda `typecheck` e `test` a cada push. Um workflow separado verifica o site publicado a cada hora.

## Segurança

Dados pessoais e sessões são criptografados em repouso, o cookie de sessão é `HttpOnly` e `SameSite=Strict`, e as escritas validam a origem. Limites conhecidos e a auditoria de dependências estão em [SECURITY.md](.github/SECURITY.md). O envio por WhatsApp usa uma biblioteca não oficial, o que traz risco de banimento do número; por isso existe o alerta por e-mail.

## Documentação

[docs/README.md](docs/README.md) tem o índice: operação, arquitetura, provedores, auditorias e o plano de melhorias. Para contribuir, veja [CONTRIBUTING.md](.github/CONTRIBUTING.md).
