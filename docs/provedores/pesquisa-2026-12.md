# Pesquisa de novos provedores e integrações (dezembro de 2026)

Complementa [ideias-de-integracao.md](ideias-de-integracao.md). Levantamento feito por busca na web; nada aqui é contrato fechado.

## Prioridade

| #   | Caminho                                                                                        | Exige contrato? | Custo        | Risco                     | Viabilidade             |
| --- | ---------------------------------------------------------------------------------------------- | --------------- | ------------ | ------------------------- | ----------------------- |
| 1   | Importar o CSV da ANTT "Empresas, Linhas e Seções" (mapa de quem opera cada rota)              | Não             | Zero         | Baixo (confirmar licença) | Alta                    |
| 2   | Contato comercial com Buson/Busbud para feed ou afiliado de comparador                         | Sim             | Desconhecido | Baixo                     | Média; cobertura grande |
| 3   | Expresso do Sul: ler os termos e, se permitido, consulta pontual com User-Agent identificado   | Não             | Zero         | Baixo a médio             | Média                   |
| 4   | Awin (Buser, Outlet, DeÔnibus), 12Go e API da Travelier                                        | Aprovação       | Comissão     | Baixo                     | Média                   |
| 5   | Monitriip (bilhetes): ver se há valor de tarifa                                                | Não             | Zero         | Médio (LGPD)              | Incerta                 |
| 6   | Omio, Rome2rio, Distribusion                                                                   | Sim             | Não público  | Baixo                     | Baixa                   |
| 7   | Google Travel Transport (exige 95% de links válidos e 90% de preço correto; é para vendedores) | Sim             | Não público  | Baixo                     | Baixa                   |

## Achados

- **Buson (antigo Guichê Virtual) e Busbud** anunciaram fusão. A Buson diz ter 250 a 300+ viações; o formulário de parceria é só para viações. Não há API ou afiliado público.
- **Busco Ônibus**: sem API pública nem afiliado; integra-se ao Outlet de Passagens e à Buson.
- **Moovit + Travelier (DeÔnibus)**: a Travelier tem "API única" para parceiros, sem documentação pública.
- **ANTT** (dados.antt.gov.br, "gerenciamento-de-autorizacoes"): CSVs mensais com prefixo, linha, tipo de serviço, origem/destino por município e UF. Não há tarifa em reais confirmada.
- **Expresso do Sul**: o `robots.txt` libera tudo, mas robots permissivo não é autorização contratual e os termos de uso não foram lidos.

## Não confirmado

Termos de uso de qualquer viação; `robots.txt` de Itapemirim e Busco (DNS falhou na pesquisa); Kaissara, Util, Eucatur, Andorinha, Real Expresso, Penha, Pássaro Marron e Reunidas não foram verificadas; licença e campos do Monitriip; existência de GTFS de rodoviárias.

## Fora de cogitação

Contornar CAPTCHA, WAF, assinaturas de requisição ou limites de taxa. É o que foi removido da ClickBus e do Mobifácil.

## Reconhecimento de 07/12/2026 (novas fontes)

Feito com poucas requisições por site, sem contornar proteção.

| Fonte                                 | Resultado                                                                                                                                                                                           |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pássaro Marron                        | **Integrada.** API Parse aberta, com a chave pública que a própria página carrega; funciona pelo servidor e pela extensão.                                                                          |
| Andorinha, Reunidas                   | **Integradas.** Marca branca da ClickBus; as viagens vêm em `__NEXT_DATA__`. O hub `-todos` existe numa marca e noutra não, então o adaptador tenta os dois formatos de slug.                       |
| Mobifácil                             | Pela extensão (a Cloudflare bloqueia o servidor).                                                                                                                                                   |
| Expresso do Sul                       | Só pelo navegador do usuário: o gateway exige um token assinado pelo JavaScript do site. Falta o fluxo da extensão que abre a página e captura a resposta de `getRoutes` (mesma ideia da ClickBus). |
| Itapemirim                            | O site vivo é novaitapemirim.com.br (API Buspay). Exige um token de conta de serviço embutida no aplicativo. Não usamos credencial embutida; fica de fora.                                          |
| Eucatur                               | API própria sem proteção visível (`api-v4.eucatur.com.br`), mas o endpoint de busca ainda não foi identificado.                                                                                     |
| Kaissara, Util, Real Expresso         | Sem busca própria: domínio estacionado ou redireciona para a Guanabara/Itapemirim.                                                                                                                  |
| Quero Passagem, BuscaOnibus, DeÔnibus | Descartados. O `robots.txt` proíbe justamente a busca por data (`?dt=`, `?departureDate=`), e Quero Passagem e DeÔnibus bloqueiam o servidor (403 e AWS WAF).                                       |
