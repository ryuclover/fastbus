import { canonicalCity } from "../shared/location";

// Mapeamento de grandes regiões metropolitanas e capitais onde a ClickBus adota o slug agregador "-todos"
const METROPOLITAN_SLUGS: Record<string, string> = {
  "sao-paulo-sp": "sao-paulo-sp-todos",
  "rio-de-janeiro-rj": "rio-de-janeiro-rj-todos",
  "belo-horizonte-mg": "belo-horizonte-mg-todos",
  "curitiba-pr": "curitiba-pr-todos",
  "campinas-sp": "campinas-sp-todos",
  "brasilia-df": "brasilia-df-todos",
  "salvador-ba": "salvador-ba-todos",
  "florianopolis-sc": "florianopolis-sc-todos",
  "porto-alegre-rs": "porto-alegre-rs-todos",
  "goiania-go": "goiania-go-todos",
  "vitoria-es": "vitoria-es-todos",
  "recife-pe": "recife-pe-todos",
  "fortaleza-ce": "fortaleza-ce-todos",
  "natal-rn": "natal-rn-todos",
  "maceio-al": "maceio-al-todos",
  "joao-pessoa-pb": "joao-pessoa-pb-todos",
  "aracaju-se": "aracaju-se-todos",
  "campo-grande-ms": "campo-grande-ms-todos",
  "cuiaba-mt": "cuiaba-mt-todos",
  "manaus-am": "manaus-am-todos",
  "belem-pa": "belem-pa-todos",
  "sao-luis-ma": "sao-luis-ma-todos",
  "teresina-pi": "teresina-pi-todos",
};

/** Slug da cidade na ClickBus, montado localmente (sem consultar a API deles). */
export function clickBusSlug(cidade: string, uf: string): string {
  const { key } = canonicalCity(cidade, uf);
  return METROPOLITAN_SLUGS[key] ?? key;
}

export async function resolverSlugClickBus(cidade: string, uf: string) {
  return clickBusSlug(cidade, uf);
}
