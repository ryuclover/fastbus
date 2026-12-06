# Busca pública e status dos provedores

A página inicial (`/`) busca passagens **sem login**. Esta página descreve como isso funciona por dentro.

## Fluxo

1. O navegador envia uma requisição por **fonte e data** (`POST /api/public/search`). Os resultados aparecem à medida que chegam e uma fonte lenta ou bloqueada não atrasa as outras.
2. O servidor valida a entrada (cidades da lista, data de hoje a um ano, origem diferente do destino, ID Jovem só entre estados diferentes), confere a origem da requisição e aplica o limite por IP.
3. A resposta vem do cache quando existe. Senão, o servidor consulta a fonte pelo mesmo pipeline do monitoramento (`queryProvider`, com validação de contrato) e guarda o resultado.

## Proteções das fontes

| Mecanismo                              | Valor                                                                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Cache de resultado bom                 | 30 minutos                                                                                                   |
| Cache de falha ou bloqueio             | 1 minuto                                                                                                     |
| Dado antigo como alternativa (_stale_) | até 12 horas, quando a fonte falha ou está em pausa; a tela avisa e mostra a idade                           |
| Limite por IP                          | 60 consultas a cada 10 minutos                                                                               |
| Fonte bloqueada (401/403/429/5xx)      | pausa de pelo menos 15 minutos, sem novas consultas                                                          |
| Pré-aquecimento                        | cron diário (09:00 UTC) em 5 rotas populares × 2 datas × 4 fontes confiáveis, em sequência e com espaçamento |

O arquivo central é `src/lib/monitoring/search/public-search.ts`; o pré-aquecimento está em `src/lib/monitoring/search/prewarm.ts`.

## ClickBus: referência de rota

A ClickBus recusa buscas automáticas por data (HTTP 403 com assinatura anti-abuso, e o `robots.txt` proíbe essas URLs). Quando isso acontece, a tela mostra o **menor preço listado para a rota**, lido do bloco `Product` (schema.org) da página pública da rota, que o site publica para buscadores. É uma referência, sem datas, horários ou preço por viagem, e só vale para passagem comum. Ver `src/lib/scrapers/clickbus/route-reference.ts`.

## Status dos provedores

`GET /api/public/providers` devolve o estado de cada fonte, calculado a partir das consultas reais das últimas 24 horas (busca pública, monitoramento e diagnóstico) e gravado em `provider_health`:

- **Funcionando**: a última resposta foi válida.
- **Instável**: houve falha depois de respostas válidas na janela.
- **Fora do ar**: só falhas na janela.
- **Em pausa**: bloqueio temporário ativo (mostra o horário).
- **Só orientação**: a fonte não permite consulta automática (Gontijo).
- **Sem teste recente**: sem consultas nas últimas 24 horas.

"Rota não operada" e "ID Jovem não confirmado" contam como resposta saudável, porque a fonte respondeu. O botão **Testar agora** consulta todas as fontes com uma rota de referência.

Um workflow do GitHub Actions (`.github/workflows/uptime.yml`) consulta esse endpoint a cada hora e avisa por e-mail quando o site ou a API falham.

## Links compartilháveis e intervalo de datas

A busca vive na URL (`src/lib/search-link.ts`), então qualquer resultado pode ser enviado a outra pessoa:

```
/?de=rio-de-janeiro-rj&para=sao-paulo-sp&data=2026-12-20&dias=mm1&tipo=id50&fontes=buser,guanabara
```

| Parâmetro   | Valores                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------- |
| `de`/`para` | slug da cidade (`cidade-uf`), somente cidades da lista                                        |
| `data`      | `AAAA-MM-DD`, a partir de hoje                                                                |
| `dias`      | `0` (padrão), `mais1..3` (dia e seguintes), `mm1..3` (antes e depois), `periodo` (com `ate=`) |
| `tipo`      | `id50` ou `id100` (omitido para passagem comum)                                               |
| `fontes`    | lista de provedores; omitido quando são todos                                                 |

Valores inválidos são ignorados, nunca confiados. Se origem, destino e data forem válidos, a página já busca ao abrir. `generateMetadata` em `src/app/page.tsx` dá título e prévia próprios à rota. O período máximo é de 7 dias para respeitar o limite de buscas por IP; a faixa de preço por dia destaca o dia mais barato.
