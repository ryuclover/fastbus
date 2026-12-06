import type { Metadata } from "next";

// Áreas privadas: nunca devem aparecer em buscadores.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function PrivateLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return children;
}
