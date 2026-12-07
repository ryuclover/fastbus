import type { Metadata } from "next";
import HomePage from "@/components/home-page";
import { cidadesSugeridas, valorCidade } from "@/lib/client/cidades-sugeridas";
import { today } from "@/lib/monitoring/alerts/schema";
import { parseSearchQuery } from "@/lib/client/search-link";

type Props = { searchParams: Promise<Record<string, string | string[]>> };

const name = (value: string) => {
  const city = cidadesSugeridas.find((c) => valorCidade(c) === value);
  return city ? `${city.nome} (${city.uf})` : "";
};

/** Links compartilhados ganham título e prévia próprios da rota. */
export async function generateMetadata({
  searchParams,
}: Props): Promise<Metadata> {
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw))
    params.set(key, Array.isArray(value) ? value[0] : value);
  const search = parseSearchQuery(params, "0000-00-00");
  if (!search?.origin || !search.destination) return {};
  const title = `Passagens de ônibus ${name(search.origin)} → ${name(search.destination)}`;
  const description = `Compare preços de passagem de ônibus de ${name(search.origin)} para ${name(search.destination)}${search.date && search.date >= today() ? ` em ${search.date.split("-").reverse().join("/")}` : ""} em várias empresas de uma vez.`;
  return {
    title,
    description,
    openGraph: { title, description },
    twitter: { title, description },
  };
}

export default function Page() {
  return <HomePage />;
}
