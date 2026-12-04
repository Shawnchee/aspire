import type { Metadata } from "next";
import { PageHeader } from "@/components/site/bits";
import { MakerBoard } from "@/components/maker/maker-board";

export const metadata: Metadata = { title: "Maker" };

export default function MakerPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
      <PageHeader eyebrow="For traders" title="Take the other side">
        Live Dutch auctions on Solana. The price falls toward a floor. First wallet wins.
      </PageHeader>
      <MakerBoard />
    </div>
  );
}
