import type { Metadata } from "next";
import { PageHeader } from "@/components/site/bits";
import { PoolPanel } from "@/components/pool/pool-panel";
import { PoolStatus } from "@/components/pool/pool-status";

export const metadata: Metadata = { title: "Backstop pool" };

export default function PoolPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
      <PageHeader eyebrow="For liquidity providers" title="Backstop pool">
        Buys at the floor price when no trader takes an auction.
      </PageHeader>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <section aria-labelledby="risk-h" className="grid content-start gap-3 rounded-2xl border border-warning/40 bg-warning-soft p-4 text-warning-foreground sm:p-5">
          <h2 id="risk-h" className="text-sm font-semibold">
            Read this before depositing
          </h2>
          <ul className="grid list-disc gap-1.5 pl-5 text-[13px] leading-relaxed">
            <li>The pool buys options. Most rounds pay nothing back; expect to lose on average.</li>
            <li>Max loss per round is the premium paid. Results are lumpy.</li>
            <li>Unhedged, with on-chain caps on premium and exposure.</li>
            <li>Idle USDC earns in Jupiter Lend. Withdrawals come from unlocked funds.</li>
            <li>Devnet, unaudited, test tokens only.</li>
          </ul>
        </section>
        <div className="grid content-start gap-4">
          <PoolStatus />
          <PoolPanel />
        </div>
      </div>
    </div>
  );
}
