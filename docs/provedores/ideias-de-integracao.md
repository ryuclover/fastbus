# FastBus: como seguir com integrações de provedores (pesquisa de 05/12/2026)

Metodologia: buscas web e leitura de páginas públicas em 05/12/2026. Eu não li os docs internos em profundidade (só o início de `provider-acquisition-review-2026-11-04.md`); o contexto do estado dos provedores veio do briefing. Informação de terceiros (diretórios de afiliados) está marcada como **não oficial**. Onde não achei, está escrito. Veja a seção final "O que não consegui confirmar".

## Resumo executivo

- O caminho legítimo e mais barato hoje é **afiliação por deeplink** (Awin/Admitad etc.) para ganhar comissão e, de quebra, ter relacionamento comercial. Isso NÃO dá dados/preços em tempo real, só link e comissão.
- **API de verdade** (preços e disponibilidade) existe como B2B fechado: ClickBus (usada por parceiros como VaideBus), Busbud (formulário de parceria), Distribusion, Travelier Connect/12Go/DeÔnibus. Nada disso aparece com preço público ou self-service para projeto pequeno.
- **Dados abertos oficiais** (ANTT) servem para catálogo de empresas/linhas e validação de cobertura, não para preço ao vivo. Não confirmei que haja tarifa ou horário em CSV.
- As ideias de maior retorno a custo zero são as que **não dependem de scraping novo**: histórico próprio, alertas multicanal, contribuição de usuários, link-out com afiliado.

---

## 1. Programas de afiliados / parceria por provedor

| Provedor | O que achei | Confiança | Fonte |
|---|---|---|---|
| ClickBus | Sem página oficial de afiliados BR encontrada. Diretórios (Shopper, FlexOffers) listam programa com deeplink; FlexOffers cita 5% (parece internacional). Versão México aparece em redes. Há parceria com Google Viagens (bus) e API usada por revendedores (VaideBus via WhatsApp). | Baixa (não oficial) | https://shopper.com/partnerships/clickbus-com-br-affiliate-program ; https://flexoffers.com/affiliate-programs/click-bus-affiliate-program ; https://www.panrotas.com.br/mercado/transporte/2025/01/vaidebus-passa-a-vender-passagens-rodoviarias-em-parceria-com-clickbus_213313.html |
| Buser | Tem programa em Awin (perfil 121032, cookie 7 dias), Admitad e Indoleads. Resultado de busca indica que o programa Awin **não aceita pessoa física**. Página `/parceiros` é só para empresas de ônibus (fretamento e marketplace de revenda); não menciona afiliado nem API. Sem API de parceiro pública. | Média (programa existe; restrição PF vem de snippet) | https://ui.awin.com/merchant-profile/121032 ; https://academy.admitad.com/buser-affiliate-program ; https://www.buser.com.br/parceiros |
| Guanabara, Cometa, 1001, Catarinense, Teresópolis, Wemobi | Aparecem como **empresas parceiras do Outlet de Passagens BR** (Awin 71273), não como programas próprios. Esse programa: CPA 4% (PT) / 3% (EN) (conflito na página), cookie 30 dias, aceita pessoa física, cupom, cashback, conteúdo; **proíbe busca direta e indireta**; nada sobre comparadores ou deeplink. | Média | https://ui.awin.com/merchant-profile/71273 |
| Itapemirim | Existe página de termos "Itapemirim BR" na Awin (63536); o texto indexado não mostra condições. | Baixa | https://ui.awin.com/merchant-profile/63536 |
| Ouro e Prata | Entrou na Lomadee em 2020. Dado antigo. | Média (2020) | https://diariodotransporte.com.br/2020/07/15/viacao-ouro-e-prata-faz-parceria-com-plataforma-digital-que-rende-comissao-para-quem-vender-passagens-da-empresa/ |
| FlixBus (Awin) | 6%. Pouco útil para rotas BR domésticas pequenas, mas existe. | Baixa-média | resultado de busca Awin (perfil não aberto por mim) |
| DeÔnibus BR (Awin) | 5%, cookie 1 dia (segundo snippet). Rede com 300+ operadoras no Brasil (Travelier). | Baixa-média | https://deonibus.com/viacao |
| Quero Passagem | Listado em Awin e afi.io. Sem API pública de revenda encontrada; faz B2B corporativo. | Baixa | https://affi.io/m/quero-passagem |
| Gontijo, Águia Branca, Embarca, Mobifácil/Grupo Comporte, Kaissara, Util, Expresso do Sul, Andorinha, Real Expresso | **Nada encontrado** de programa de afiliados ou API própria. Gontijo e Águia Branca vendem via plataformas de terceiros (ClickBus/Busco). Grupo Comporte tem promoções no Diário do Transporte, sem programa visível. | Nada confirmado | n/a |

Agregadores: **Awin** (BR exige conta registrada no Brasil, BRL) é onde há mais bus (Buser, Outlet, FlixBus, DeÔnibus, Quero Passagem). **Lomadee** teve Ouro e Prata. **Afilio**: nenhum resultado. **Admitad/Indoleads**: Buser. Termos: https://www.awin.com/docs.awin.com/Legal/Publisher+Terms/2025/BR_PT-Awin-Brazil-Publisher-terms-August-2025.pdf

Aviso importante para um comparador: vários programas proíbem "busca direta/indireta" ou exigem aprovação de cada tipo de publisher. Um comparador não é "cupom" nem "conteúdo" claro; a aprovação é caso a caso. Escreva ao programa descrevendo o produto antes de investir.

## 2. APIs e ecossistemas de distribuição

| Ecossistema | Acesso a projeto pequeno? | Custo/limites conhecidos | Fonte |
|---|---|---|---|
| Busbud | API e white label **via formulário de parceria** (partner@busbud.com); afiliado via CJ, aberto a qualquer site. Cobre algumas rotas BR (ex.: operadora BUSCO, 21 cidades). Cobertura BR parece limitada. | API: revenda de receita, termos "discutidos no setup", sem preço público. Afiliado: 1,6% (FlexOffers) vs 5% (Travelpayouts), fontes divergem. | https://www.busbud.com/en/distribution ; https://www.busbud.com/en/affiliate |
| Omio | Lançou Brasil (300+ operadoras de bus/voo). Programa de afiliados com Search API, widgets, deeplinks. **Não confirmei se a API traz inventário BR.** | Comissão variável por mercado | https://www.omio.co.uk/affiliate ; https://www.traveldailynews.com/tour-operators/omio-expands-to-south-america-with-brazil-launch/ |
| 12Go (Travelier) | Afiliado aberto: 50% da margem líquida, cookie 30 dias; deeplinks, formulário, timetable, widgets; feed de dados/API para casos mais complexos. Página LATAM na Awin. Foco histórico é Ásia; cobertura BR via DeÔnibus/Travelier. | revenue share sobre margem (não sobre o bilhete) | https://agent.12go.asia/ ; https://ui.awin.com/merchant-profile/115078 |
| Distribusion | B2B por parceria (Embarca.ai usa). Sem programa público para pequenos. | Não público | https://www.distribusion.com/news/how-distribusion-is-closing-the-gap-between-offline-and-online-bus-sales-in-brazil |
| TotalBus (RJ Consultores) / Praxio Luna | São **sistemas de venda das empresas**; existe política de integração técnica com webservices Swagger, mas a integração é feita a pedido da empresa cliente. Não é API pública. | Não público | https://www.rjconsultores.com.br/politica-de-integracao-tecnica-da-rj-consultores.pdf |
| ClickBus API | Existe (VaideBus usa). Sem docs públicas nem preço. Parceiro de Google Viagens. | Não público | link ClickBus acima |
| Quero Passagem | Sem API pública achada; foco B2B corporativo. | n/a | https://www.panrotas.com.br/tudo-sobre/quero-passagem |
| Google Travel (transport) | Programa de integração para parceiros de transporte (feed). É para quem vende, não para comparadores. | n/a | https://developers.google.com/travel/transport |
| Eucatur, Wanderu, Rome2rio, BlaBlaCar | **Não pesquisei a fundo / nada confirmado.** Google Viagens teve parceria com BlaBlaCar (data não confirmada). | n/a | https://www.mercadoeeventos.com.br/?p=570689 |

Leitura prática: o único "plug" com cara de self-service é **12Go** (afiliado + possível feed) e **Busbud** (formulário). Ambos arriscam trazer cobertura BR fraca. Vale mandar e-mail curto: "comparador independente, tráfego X, posso receber feed/API de leitura?".

## 3. Fontes oficiais abertas

| Fonte | O que serve | Status |
|---|---|---|
| Portal de dados abertos ANTT, https://dados.antt.gov.br/tl/dataset | Lista conjuntos de passageiros: empresas habilitadas (autorização/fretamento), veículos, motoristas, **dados do serviço regular interestadual sob autorização**, Monitriip (bilhetes). Bom para catálogo de empresas e linhas. | Vi apenas via busca. Meu acesso direto à página falhou (erro de DNS); não confirmei campos, formatos, atualização. |
| Monitriip (bilhete de passagem) | Pode permitir estatística de uso/tarifa real. | Não confirmei campo de preço nem se é público em CSV. |
| Serviço gov.br "consultar linhas semiurbano" | Só linhas semiurbanas interestaduais. | https://www.gov.br/pt-br/servicos/consultar-linhas-do-servico-rodoviario-interestadual-semiurbano-de-passageiros |
| Anuário/dados TRIIP (ANTT) | Estatísticas de passageiros e nº de linhas por origem, em PDF. Bom para validar cobertura, não para horário. | https://www.gov.br/antt/pt-br/assuntos/passageiros/anuario-estatistico-do-TRIIP/2024/anuario-estatistico-triip-2024 |
| Plano de Dados Abertos ANTT 2025-27 | Diz que bases publicadas seguem no portal; mostra o que vem aí. | https://www.gov.br/antt/pt-br/acesso-a-informacao/PlanodeDadosAbertos_ANTT_2025_2027_atualizado_dez_2025.pdf |
| API Conecta gov.br: IDJOVEM consulta de situação cadastral | Valida o documento ID Jovem para empresas de transporte interestadual; versão v1 de 2022. **Não é de vagas por viagem.** Exige credenciamento institucional. | https://www.gov.br/conecta/catalogo/apis/id-jovem |
| Janela de linhas ANTT 2026 | Notícia: Águia Branca conquistou 1.526 mercados na primeira janela. Útil para entender expansão de cobertura. | https://diariodotransporte.com.br/2026/05/05/viacao-aguia-branca-conquista-1526-mercados-e-acirra-briga-com-itapemirim-e-gontijo-na-primeira-janela-de-linhas-rodoviarias-da-antt/ |
| GTFS de rodoviárias/interestadual | **Nada encontrado.** | n/a |

Uso sugerido: importar a lista de empresas habilitadas + linhas regulares para montar `empresa x mercado (origem/destino)` e usar como "mapa do que deveria existir"; comparar com o que cada scraper retorna para medir cobertura. Isso reforça o ponto 4 da revisão interna (estado coberto não prova rota operada).

## 4. Ideias experimentais (custo zero)

| # | Ideia | Valor | Esforço | Risco legal/ToS | Como começar |
|---|---|---|---|---|---|
| A | **Histórico próprio de preços** + "melhor dia para viajar" | Alto, diferencial real e dado proprietário | M | Baixo se só guardar o que você já coleta sob demanda; evite crawling agendado volumoso (ver `scraper-care.md`) | Gravar (rota, data viagem, data coleta, provedor, classe, preço em centavos) a cada busca real; mostrar mín/mediana por dia da semana quando houver N amostras |
| B | **Contribuição colaborativa**: usuário informa preço visto/pago (com print opcional) | Alto onde scraping é bloqueado (ClickBus, Gontijo) | M | Baixo; moderar, rotular "reportado por usuário", LGPD sem dados pessoais | Formulário 3 campos por resultado + peso por recência; sem confiar em um único relato |
| C | **Extensão/bookmarklet** que lê o preço na página que o usuário já abriu (client-side) | Alto: resolve Gontijo/ClickBus sem servidor | M-G | Médio: ToS de alguns sites vedam automação; leitura do DOM da própria sessão do usuário é zona cinzenta. Não confirmei posição de nenhum provedor. Não envie cookies/dados pessoais | Começar por bookmarklet que só lê JSON-LD/DOM visível e envia rota+preço+hora ao seu endpoint com consentimento |
| D | **Feed RSS/Atom e iCal de alertas** | Médio, barato, sem app | P | Nenhum | Endpoint por token do alerta que lista quedas de preço; iCal com "dia mais barato" |
| E | **Bot Telegram** de alertas | Médio-alto, canal gratuito (WhatsApp já é caro/limitado, ver `daytona-whatsapp.md`) | P-M | Baixo; seguir ToS Bot API | Comando `/alerta rota data`, reutilizar o motor de alertas existente |
| F | **PWA com push** | Médio | M | Nenhum | Service worker + Web Push (VAPID), fallback email. iOS exige PWA instalado |
| G | **Alerta de cota ID Jovem** (vaga liberada/escassa) | Alto, nicho engajado | M | Baixo-médio: depende do scraping já existente dos provedores | Reaproveitar confirmação de cota; avisar só em transição (sem vaga para com vaga), com cooldown |
| H | **Previsão sazonal** (feriados/vésperas) | Médio | P-M | Nenhum | Calendário de feriados + histórico (A); mostrar "costuma subir X% na véspera" só com amostra suficiente. Sem histórico, usar texto genérico explícito |
| I | **Trechos combinados** (conexão própria A→B→C com 2 bilhetes) | Médio-alto em rotas sem direto | G | Médio: risco ao usuário (perda de conexão); avisar claramente, mínimo de folga | Só combinar quando consulta A→B e B→C já saem de provedores funcionando; folga mínima 3h, rotular "bilhetes separados" |
| J | **Comparação com voo e carona** (BlaBlaCar) | Médio | M | BlaBlaCar sem API pública confirmada; usar só deeplink/link de busca | Link-out, não scraping. Voo: deeplink para buscador |
| K | **Widget embedável** de "preço de referência" por rota | Médio (aquisição por backlinks) | M | Baixo | iframe/JSON estático por rota com atribuição; já temos JSON-LD ClickBus como referência |
| L | **Páginas de rota estáticas (SEO)** com histórico + preço referência + link afiliado | Alto a longo prazo | M | Baixo | Gerar ISR de ~200 rotas mais buscadas; combina A, K e afiliados |
| M | **Catálogo ANTT** (empresas x mercados) | Médio, interno | M | Baixo (dado público) | Importar dataset de serviço regular; relatório de cobertura por provedor |

## 5. Top 5 recomendações, em ordem de ação (dev solo, orçamento zero)

1. **Registrar-se como publisher na Awin Brasil e pedir aprovação** em Buser (observar restrição PF: pode ser necessário CNPJ/MEI), Outlet de Passagens (aceita PF mas proíbe busca; descrever o site como comparador/conteúdo), FlixBus e DeÔnibus. Em paralelo, escrever a ClickBus, 12Go e Busbud perguntando por feed/API para comparador. Resultado: receita e canal legítimo; prazo de dias; esforço P. Risco: reprovação, sem prejuízo.
2. **Histórico próprio de preços (A) + páginas de rota estáticas (L)**. Transforma cada busca em ativo e dá conteúdo indexável para o link de afiliado. Esforço M, risco baixo.
3. **Alertas multicanal baratos: Telegram (E) + RSS/iCal (D)**, depois PWA push (F). Reutiliza o motor de alertas e evita o custo/limite do WhatsApp. Incluir alerta de cota ID Jovem (G) como primeiro caso de uso.
4. **Cobertura honesta**: importar dados ANTT (M) para medir cobertura por provedor e exibir "link manual / referência / ao vivo" por empresa, em vez de fingir cobertura (Gontijo e ClickBus). Fase 1: só confirmar o que o portal realmente publica.
5. **Contribuição colaborativa (B) e, depois, bookmarklet client-side (C)** para os provedores bloqueados. Fazer B primeiro (sem dúvida legal); C só após ler os Termos de Uso de cada site e começar com leitura de JSON-LD/DOM do usuário, com consentimento.

Não recomendo: aumentar volume de scraping de Mobifácil/ClickBus/Gontijo nem contornar Cloudflare Turnstile ou o header assinado da ClickBus (risco de ToS/anti-bot e instabilidade). O `robots.txt` da ClickBus já proíbe URLs de busca com data, conforme o briefing.

## O que não consegui confirmar

- Se existe **programa de afiliados oficial da ClickBus Brasil** ativo e suas condições (só diretórios de terceiros).
- Comissão/regras exatas da Buser na Awin (a restrição a pessoa física veio de snippet de busca, não li a página completa), e se comparadores são aceitos.
- Qualquer programa de afiliados ou API de Gontijo, Águia Branca, Guanabara (próprio), Embarca, Mobifácil/Grupo Comporte, Kaissara, Util, Expresso do Sul, Andorinha, Real Expresso, Eucatur: nada encontrado (ausência de evidência, não prova de inexistência).
- Programa da Itapemirim na Awin (o texto de termos não veio) e Afilio (zero resultados).
- Se Omio, Busbud ou 12Go têm inventário BR utilizável via API; preços, limites e eligibilidade de qualquer API B2B (ClickBus, Distribusion, Busbud, Travelier Connect).
- **Conteúdo real do portal ANTT**: não consegui abrir dados.antt.gov.br (erro de DNS); não sei se há tarifa, horário, formato CSV e frequência de atualização. Não confirmei se o Monitriip é público em nível de bilhete/preço.
- Existência de GTFS de rodoviárias/terminais, Moovit/Rome2rio/Wanderu/BlaBlaCar API pública, e dados abertos de terminais (não pesquisei a fundo).
- Datas/validade das condições de comissão (fontes de diretório podem estar desatualizadas) e o que cada ToS diz sobre extensão/leitura client-side.
- Não verifiquei se há conteúdo novo nos docs internos além do início de `provider-acquisition-review-2026-11-04.md`.
