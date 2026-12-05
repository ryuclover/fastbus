import type { Metadata, Viewport } from 'next'
import './globals.css'

const origin =
  process.env.APP_ORIGIN ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : 'http://localhost:3000')

const title = 'FastBus: compare passagens de ônibus sem criar conta'
const description =
  'Compare preços de passagem de ônibus em várias empresas de uma vez, inclusive ID Jovem, e receba um alerta quando o preço cair.'

export const metadata: Metadata = {
  metadataBase: new URL(origin),
  title: { default: title, template: '%s | FastBus' },
  description,
  applicationName: 'FastBus',
  keywords: ['passagem de ônibus', 'comparar passagens', 'ID Jovem', 'passagem barata', 'alerta de preço'],
  alternates: { canonical: '/' },
  openGraph: { type: 'website', locale: 'pt_BR', siteName: 'FastBus', title, description, url: '/' },
  twitter: { card: 'summary', title, description },
  icons: { icon: '/icon.svg' },
  robots: { index: true, follow: true },
}

export const viewport: Viewport = { themeColor: '#17624c', width: 'device-width', initialScale: 1 }

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR"><body className="font-sans antialiased">{children}</body></html>
}
