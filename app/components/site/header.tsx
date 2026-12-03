"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { WalletButton } from "./wallet-button";
import { ThemeToggle } from "./theme-toggle";
import { Wordmark } from "./wordmark";

const NAV = [
  { href: "/trade", label: "Board" },
  { href: "/rfq", label: "RFQ" },
  { href: "/hedge", label: "Hedge" },
  { href: "/earn", label: "Earn" },
  { href: "/plans", label: "My plans" },
  { href: "/infra", label: "Infra" },
];

export function SiteHeader() {
  const path = usePathname();
  const active = (href: string) => path === href || path.startsWith(`${href}/`) || (href === "/plans" && path.startsWith("/plan/"));
  return (
    <header className="sticky top-0 z-40 border-b border-ink bg-secondary">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
        <Link href="/" className="rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" aria-label="Aspire home">
          <Wordmark />
        </Link>
        <span className="hidden rounded border border-ink px-1.5 py-0.5 font-mono text-[11px] sm:inline">devnet</span>
        <nav aria-label="Main" className="ml-2 hidden items-center gap-5 md:flex">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active(n.href) ? "page" : undefined}
              className={cn(
                "rounded-sm py-1.5 font-ui text-[15px] text-foreground underline-offset-[6px] transition-colors duration-100 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                active(n.href) && "underline",
              )}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <ThemeToggle />
          <WalletButton />
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="size-10 md:hidden" aria-label="Open menu">
                <Menu aria-hidden />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-72">
              <SheetHeader>
                <SheetTitle>
                  <Wordmark />
                </SheetTitle>
              </SheetHeader>
              <nav aria-label="Mobile" className="flex flex-col gap-1 px-4">
                {NAV.map((n) => (
                  <Link
                    key={n.href}
                    href={n.href}
                    className={cn("rounded-lg px-3 py-2.5 font-ui text-[15px]", active(n.href) ? "bg-secondary underline underline-offset-4" : "text-foreground")}
                  >
                    {n.label}
                  </Link>
                ))}
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
