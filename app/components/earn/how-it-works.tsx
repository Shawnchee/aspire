"use client";

import { BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

/** The only place options vocabulary appears in the earn flow (SPEC §5). */
export function HowItWorks() {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="ghost" className="-ml-3 h-10 gap-2 text-sm">
          <BookOpen className="size-4" aria-hidden /> How it works
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="font-display text-xl">How it works</SheetTitle>
          <SheetDescription>Optional reading.</SheetDescription>
        </SheetHeader>
        <div className="grid gap-6 px-4 pb-8 text-sm leading-relaxed">
          <section className="grid gap-2">
            <h3 className="font-medium">&ldquo;Buy cheaper&rdquo; is a cash-secured put</h3>
            <p className="text-muted-foreground">
              You sell a put at your price and get a premium upfront. Your USDC sits in Jupiter Lend as collateral. At expiry, if SOL
              settles below your price you buy it at your price; otherwise you keep your USDC. The premium is yours either way.
            </p>
          </section>
          <section className="grid gap-2">
            <h3 className="font-medium">&ldquo;Sell higher&rdquo; is a covered call</h3>
            <p className="text-muted-foreground">
              Reverse: your SOL (WSOL in Jupiter Lend) backs a call at your sell price.
            </p>
          </section>
          <section className="grid gap-2">
            <h3 className="font-medium">Who pays you, and how much</h3>
            <p className="text-muted-foreground">
              A Dutch auction starts at 1.3× fair value (Deribit, OKX, Bybit, Binance quotes) and falls to a floor near the best bid. Any wallet
              can take it; otherwise the backstop pool buys at the floor. Aspire keeps 10% of each premium; numbers shown are after that fee.
            </p>
          </section>
          <section className="grid gap-2">
            <h3 className="font-medium">How the price is checked</h3>
            <p className="text-muted-foreground">
              Settlement uses the median of Pyth samples just before expiry. Touching your price mid-round does nothing.
            </p>
          </section>
          <section className="grid gap-2">
            <h3 className="font-medium">The desk can&apos;t break your limits</h3>
            <p className="text-muted-foreground">
              Rules and a pricer set each round, no AI model. Your limits (price, deadline, minimum pay) are enforced by the Solana program. Decision memos are hashed on-chain.
            </p>
          </section>
          <section className="grid gap-2">
            <h3 className="font-medium">Risks, plainly</h3>
            <p className="text-muted-foreground">
              A crash still fills your buy at your price; a rally still fills your sell at your price. Solana devnet, test tokens, unaudited.
            </p>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
