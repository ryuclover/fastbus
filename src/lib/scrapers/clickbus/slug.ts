import { canonicalCity } from "../shared/location";

// Capitais onde a ClickBus adota o slug agregador "-todos". Conferido em 07/12/2026: nas demais
// (Salvador, Florianópolis, Cuiabá, Manaus, Belém, São Luís, Teresina) o "-todos" não existe e a
// página redireciona para a home, então vale o slug simples.
const METROPOLITAN_SLUGS: Record<string, string> = {
  "sao-paulo-sp": "sao-paulo-sp-todos",
  "rio-de-janeiro-rj": "rio-de-janeiro-rj-todos",
  "belo-horizonte-mg": "belo-horizonte-mg-todos",
  "curitiba-pr": "curitiba-pr-todos",
  "campinas-sp": "campinas-sp-todos",
  "brasilia-df": "brasilia-df-todos",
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
};

/** Slug da cidade na ClickBus, montado localmente (sem consultar a API deles). */
export function clickBusSlug(cidade: string, uf: string): string {
  const { key } = canonicalCity(cidade, uf);
  return METROPOLITAN_SLUGS[key] ?? key;
}

export async function resolverSlugClickBus(cidade: string, uf: string) {
  return clickBusSlug(cidade, uf);
}
