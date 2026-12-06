import { redirect } from "next/navigation";

/** A busca fica na página inicial e dispensa conta; links antigos mantêm os parâmetros. */
export default async function BuscarRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams))
    query.set(key, Array.isArray(value) ? value[0] : value);
  redirect(query.size ? `/?${query}` : "/");
}
