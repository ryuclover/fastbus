# Contribuindo

Projeto pessoal, mas o fluxo abaixo mantém tudo reproduzível.

## Preparar

```sh
npm ci
npm run setup      # cria .env.local com uma chave aleatória
npm run dev        # http://localhost:3000
```

Requisitos: Node.js 22.17 ou superior. Chrome só é necessário para o WhatsApp e para o `test:e2e`.

## Antes de abrir um PR ou publicar

```sh
npm run typecheck
npm test
npm run build      # opcional, mas rode se mexeu em rotas ou configuração
```

O CI roda `typecheck` e `test` em todo push e PR.

## Onde fica cada coisa

| Pasta | Conteúdo |
|---|---|
| `app/` | Páginas (`/` busca pública, `/painel` conta e alertas, `/admin`) e rotas de API |
| `components/` | Componentes React |
| `src/lib/scrapers/<fonte>/` | Um adaptador por provedor (cliente, parser, mapeador) |
| `src/lib/monitoring/` | Busca pública, monitoramento, alertas, e-mail, WhatsApp, saúde das fontes |
| `src/lib/server/` | Banco (SQLite local, Turso na nuvem), criptografia, HTTP, jobs |
| `tests/` | Testes (`node:test` via `tsx`) e fixtures |
| `docs/` | Documentação (comece por `docs/README.md`) |

## Regras para os provedores

- Teste novos adaptadores **pelo pipeline real** (`adaptadoresProvedores` em `src/lib/services/provedores.ts`), que inclui a validação de contrato. Chamar só o scraper cru esconde erros.
- Respeite `docs/provedores/cuidados-de-scraping.md`: poucas requisições, espaçadas, nada de burlar CAPTCHA, assinatura anti-abuso ou limite de taxa.
- Rota que a fonte não atende deve virar `COVERAGE_NOT_IMPLEMENTED`, nunca bloqueio nem falha.
- Use fixtures sanitizadas em `tests/fixtures/` em vez de chamar a rede nos testes.

## Segredos

Nunca versione `.env*` (exceto `.env.example`), dados de `data/`, perfis de navegador ou capturas com dados reais. Veja [SECURITY.md](SECURITY.md).
