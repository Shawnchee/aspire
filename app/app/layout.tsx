import type { Metadata } from "next";
import Link from "next/link";
import { DM_Mono, DM_Sans } from "next/font/google";
import { Providers } from "@/components/providers";
import { SiteHeader } from "@/components/site/header";
import { Wordmark } from "@/components/site/wordmark";
import { StatusBanner } from "@/components/site/status-banner";
import "./globals.css";

const sans = DM_Sans({ variable: "--font-dm-sans", subsets: ["latin"], weight: ["400", "500", "700"], display: "swap" });
const mono = DM_Mono({ variable: "--font-dm-mono", subsets: ["latin"], weight: ["400", "500"], display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL("https://bide-token.vercel.app"),
  title: { default: "Aspire — Options infrastructure on Solana, hedged on Phoenix.", template: "%s · Aspire" },
  description:
    "Set the price you want to buy or sell SOL at and a deadline. Aspire pays you upfront every round while you wait, and your funds earn Jupiter Lend interest. Solana devnet.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${sans.variable} ${mono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <Providers>
          <SiteHeader />
          <StatusBanner />
          <main className="flex-1">{children}</main>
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
        </Providers>
      </body>
    </html>
  );
}
