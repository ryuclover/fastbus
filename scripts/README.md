# Scripts

Todos rodam da raiz do repositório (`npx tsx scripts/<nome>.ts` ou `node scripts/<nome>.mjs`). Os mais usados têm atalho no `package.json`.

| Script                                                                                                                           | Para quê                                                                           | Atalho                               |
| -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------ |
| `setup.mjs`                                                                                                                      | Cria `.env.local` com chave aleatória e acha o Chrome                              | `npm run setup`                      |
| `worker.ts`                                                                                                                      | Worker contínuo: monitoramento, alertas (WhatsApp e e-mail), buscas e diagnósticos | `npm run worker`                     |
| `admin.ts`                                                                                                                       | Promove ou cria administradores                                                    | `npm run admin -- email@exemplo.com` |
| `build-cloud-worker.mjs`, `build-traces.mjs`                                                                                     | Passos de `prebuild` e `postbuild`                                                 | automático no `npm run build`        |
| `cloud-worker.ts`, `cloud-environment.ts`, `prepare-cloud.ts`                                                                    | Execução na nuvem (Vercel Sandbox) e preparo do snapshot                           | —                                    |
| `daytona-whatsapp.ts`                                                                                                            | Processo do WhatsApp no Daytona                                                    | —                                    |
| `test-interval-search.ts`                                                                                                        | Compara preços de um intervalo de datas                                            | `npm run compare:interval`           |
| `verify-e2e.ts`                                                                                                                  | Teste ponta a ponta contra o build de produção (HTTPS local, banco temporário)     | `npm run test:e2e`                   |
| `verify-ui.mjs`                                                                                                                  | Capturas e checagens visuais do painel e da administração                          | —                                    |
| `verify-http.mjs`, `verify-clickbus-browser.mjs`, `verify-daytona-profile.mjs`, `verify-free-egress.ts`, `diagnose-whatsapp.mjs` | Verificações manuais de ambiente (rede, navegador, perfil do WhatsApp)             | —                                    |

Experimentos descartáveis ficam em `scratch/`, que o git ignora.
