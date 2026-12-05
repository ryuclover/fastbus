# Documentação do FastBus

| Pasta | Conteúdo |
|---|---|
| [guia-de-operacao.md](guia-de-operacao.md) | Rodar localmente, administração, QR do WhatsApp, monitoramento, proxies, testes e execução na Vercel |
| [arquitetura/](arquitetura/) | Como as peças funcionam: [Vercel + Turso](arquitetura/vercel.md), [WhatsApp no Daytona](arquitetura/whatsapp-daytona.md), [busca pública e status](arquitetura/busca-publica.md), [busca manual com conta](arquitetura/busca.md), [avisos por e-mail](arquitetura/avisos-por-email.md) |
| [provedores/](provedores/) | Estado das fontes ([resultados](provedores/resultados.md)), [cuidados de scraping](provedores/cuidados-de-scraping.md), [aquisição de ofertas](provedores/aquisicao-de-ofertas-2026-11-04.md) e [ideias de integração](provedores/ideias-de-integracao.md) (afiliados, APIs, dados abertos) |
| [auditorias/](auditorias/) | Revisões datadas: operacional, tech lead, correções, refatoração e confiabilidade do WhatsApp |
| [melhorias/](melhorias/) | Plano de melhorias em 13 guias e o [progresso](melhorias/PROGRESSO.md) |
| [diagnostics/](diagnostics/) | Evidências brutas (JSON, capturas) usadas pelas auditorias e pelo mapeamento do ClickBus |
| [screenshots/](screenshots/) | Capturas usadas no README (dados fictícios) |

Convenção: documentos datados levam a data no nome (`aaaa-mm-dd`) e não são reescritos depois; o estado atual fica no guia de operação e em `provedores/resultados.md`.
