import { redirect } from "next/navigation";

/** A busca agora fica na página inicial e dispensa conta. */
export default function BuscarRedirect() {
  redirect("/");
}
