import type { Metadata } from "next";
import Link from "next/link";
import { DM_Mono, DM_Sans } from "next/font/google";
import { Providers } from "@/components/providers";
import { SiteHeader } from "@/components/site/header";
import { Wordmark } from "@/components/site/wordmark";
import { StatusBanner } from "@/components/site/status-banner";
import { AppChrome } from "@/components/site/chrome";
import "./globals.css";

const sans = DM_Sans({ variable: "--font-dm-sans", subsets: ["latin"], weight: ["400", "500", "700"], display: "swap" });
const mono = DM_Mono({ variable: "--font-dm-mono", subsets: ["latin"], weight: ["400", "500"], display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL("https://bide-token.vercel.app"),
  title: { default: "Aspire — Options infrastructure on Solana, hedged on Phoenix.", template: "%s · Aspire" },
  description:
    "Options RFQ on Solana devnet, delta-hedged with a simulated Phoenix SOL-PERP position. API, SDK and MCP.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${sans.variable} ${mono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <Providers>
          <AppChrome><SiteHeader /><StatusBanner /></AppChrome>
          <main className="flex-1">{children}</main>
          <AppChrome>
          <footer className="border-t border-ink bg-secondary">
            <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div className="flex flex-wrap items-center gap-4">
                <Link href="/" aria-label="Aspire home" className="rounded-md text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"><Wordmark /></Link>
                <p>Solana devnet. Unaudited — test tokens only.</p>
              </div>
              <nav aria-label="Footer" className="flex gap-4">
                <Link href="/maker" className="py-2 hover:text-foreground">For market makers</Link>
                <Link href="/pool" className="py-2 hover:text-foreground">Backstop pool</Link>
              </nav>
            </div>
          </footer>
          </AppChrome>
        </Providers>
      </body>
    </html>
  );
}
