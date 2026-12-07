import { scrapeWhiteLabel, type WhiteLabel } from "./clickbus-whitelabel";

const ANDORINHA: WhiteLabel = {
  provider: "Andorinha",
  name: "Andorinha",
  host: "andorinha.clickbus.com.br",
};
const REUNIDAS: WhiteLabel = {
  provider: "Reunidas",
  name: "Reunidas",
  host: "passagens.reunidas.com.br",
};

type Args = [string, string, string, string, string, boolean?];
export const scrapeAndorinha = (...a: Args) =>
  scrapeWhiteLabel(ANDORINHA, ...a);
export const scrapeReunidas = (...a: Args) => scrapeWhiteLabel(REUNIDAS, ...a);
