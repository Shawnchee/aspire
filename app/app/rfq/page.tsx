import type { Metadata } from "next";
import { PageHeader } from "@/components/site/bits";
import { RfqTerminal } from "@/components/rfq/rfq-terminal";

export const metadata: Metadata = { title: "Aspire RFQ" };

export default function RfqPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
      <PageHeader eyebrow="Aspire · options RFQ infrastructure" title="Request a quote">
        <p className="mb-2">
          <span className="inline-flex flex-wrap items-center gap-x-2 rounded-full border border-warning/40 bg-warning-soft px-2.5 py-0.5 text-xs font-medium text-warning-foreground">
            Options: Solana devnet · Hedge: simulated at Phoenix mainnet prices
          </span>
        </p>
        Firm 30 s quotes on SOL vanillas, spreads, butterflies and condors, priced from up to four venues&apos; vols (two must agree). Same quote via API, SDK or MCP.
      </PageHeader>
      <RfqTerminal />
    </div>
  );
}
