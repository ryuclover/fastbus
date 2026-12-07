# Avisos por e-mail

Alternativa ao WhatsApp: o alerta chega no e-mail da conta, sem depender de celular pareado nem de navegador.

## Como o usuário ativa

No painel (`/painel`), o cartão **Avisos por e-mail** envia um código de 6 dígitos para o e-mail da própria conta. Depois de confirmar o código, os avisos ficam ativos e podem ser pausados ou reativados. A confirmação é obrigatória porque o cadastro não valida o e-mail: sem ela, qualquer pessoa poderia mandar mensagens para um endereço de terceiros.

Limites: 3 códigos por hora por conta e por endereço, validade de 15 minutos e 5 tentativas por código.

## Como funciona o envio

- `src/lib/monitoring/alerts/email.ts` guarda o estado em `email_contacts` e as entregas em `email_deliveries` (uma linha por alerta, chave primária = no máximo um envio por alerta).
- O envio usa a API HTTP do [Resend](https://resend.com) por `fetch`, sem dependência extra. Nada do endereço nem do conteúdo é registrado em log.
- A entrega é independente do WhatsApp: quem ativa os dois recebe nos dois. Alertas vencidos ou de monitoramentos pausados são ignorados, e falhas repetem até 3 vezes com espera crescente.
- Na Vercel, o envio acontece no próprio cron `/api/cron/monitor`, logo depois da rodada. No servidor persistente, o `scripts/dev/worker.ts` faz o mesmo a cada ciclo.
- Se o processo cair durante o envio, o alerta fica como "em envio" e não é repetido (preferimos perder um aviso a mandar duplicado).

## Configuração

| Variável | Para quê |
|---|---|
| `RESEND_API_KEY` | Chave do Resend. Sem ela, o e-mail fica desativado e o cartão avisa. |
| `FASTBUS_EMAIL_FROM` | Remetente. O padrão (`onboarding@resend.dev`) só entrega para o dono da conta Resend. Para enviar a qualquer pessoa, verifique um domínio no Resend. |

Cadastre as duas na Vercel (Settings → Environment Variables) ou no `.env.local`.
