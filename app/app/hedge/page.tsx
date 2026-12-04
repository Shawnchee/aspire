import type { Metadata } from "next";
import { PageHeader } from "@/components/site/bits";
import { HedgeDashboard } from "@/components/hedge/hedge-dashboard";

export const metadata: Metadata = { title: "Aspire hedge" };

export default function HedgePage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
      <PageHeader eyebrow="hedge" title="Pool hedge">
        <p className="mb-2">
          <span className="inline-flex flex-wrap items-center gap-x-2 rounded-full border border-warning/40 bg-warning-soft px-2.5 py-0.5 text-xs font-medium text-warning-foreground">
            Options on devnet · Hedge simulated at Phoenix prices
          </span>
        </p>
        A SOL-PERP position offsets the pool&apos;s SOL exposure.
      </PageHeader>
      <HedgeDashboard />
    </div>
  );
}
