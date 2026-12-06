import type { AlertTransport } from "./whatsapp";

/**
 * Procura o número no WhatsApp. Contas brasileiras antigas ainda podem estar registradas sem o
 * 9º dígito (55 + DDD + 8 dígitos), então o número com 9 dígitos é tentado primeiro e, se não
 * existir, a forma antiga. Só o destinatário já confirmado pela conta é consultado.
 */
export async function lookupRecipient(
  transport: Pick<AlertTransport, "getNumberId">,
  e164: string,
) {
  const digits = e164.replace(/^\+/, "");
  const found = await transport.getNumberId(digits);
  if (found) return found;
  const legacy = /^(55\d{2})9(\d{8})$/.exec(digits);
  return legacy ? transport.getNumberId(legacy[1] + legacy[2]) : null;
}
