import type { Metadata } from "next";
import { PageHeader } from "@/components/site/bits";
import { QuoteBoard } from "@/components/trade/board";

export const metadata: Metadata = { title: "Aspire Board" };

export default function TradePage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
      <PageHeader eyebrow="Aspire · quote board" title="Sell to the pool">
        Ready prices for selling SOL puts and calls to Aspire. Pick a price and click Sell.
      </PageHeader>
      <QuoteBoard />
    </div>
  );
}
