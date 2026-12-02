// Plain-English risk summary from the numbers only. Deterministic template: no LLM, nothing here sets a size or price.
import type { HedgeStatus } from "../hedge/keeper.js";
import type { PoolDelta } from "../risk/delta.js";

const usd = (x: number) => `${x < 0 ? "−" : ""}$${Math.abs(x).toFixed(2)}`;
const sol = (x: number) => `${x < 0 ? "−" : ""}${Math.abs(x).toFixed(3)} SOL`;

export function riskSummary(risk: PoolDelta | null, h: HedgeStatus): string {
  const out: string[] = [];
  if (!risk || !risk.complete) {
    out.push(`Pool risk is not available right now${risk?.warnings.length ? ` (${risk.warnings.join("; ")})` : ""}, so the hedge is holding still.`);
  } else {
    const legs = risk.legs.length;
    out.push(
      `The pool is ${risk.deltaSol >= 0 ? "long" : "short"} ${sol(Math.abs(risk.deltaSol))} (${usd(Math.abs(risk.deltaUsd))}) of SOL price exposure: ` +
        `${sol(risk.freeWsolSol)} held as free WSOL${risk.wsolReceivableSol ? `, ${sol(risk.wsolReceivableSol)} owed from exercised calls` : ""}` +
        `${legs ? `, and ${legs} live option${legs > 1 ? "s" : ""} adding ${sol(risk.putLegsSol + risk.callLegsSol)}` : ", and no live options"}.`,
    );
  }
  if (h.position.sizeSol !== 0 || h.poolDeltaSol !== null) {
    const net = h.netDeltaSol;
    out.push(
      (h.position.sizeSol === 0 ? "The hedge is flat" : `The hedge is ${h.position.sizeSol < 0 ? "short" : "long"} ${sol(Math.abs(h.position.sizeSol))} of SOL-PERP`) +
        `${net !== null ? `, leaving a net exposure of ${sol(net)}` : ""}. Fills are simulated at Phoenix mainnet prices.`,
    );
  }
  if (h.halted) out.push(`The keeper is halted: ${h.haltReason}.`);
  if (h.killSwitch) out.push("The kill switch is on: the hedge is being closed and will not reopen.");
  const p = h.pnl;
  out.push(
    `Since ${new Date(h.startedAt).toISOString().slice(0, 16).replace("T", " ")} UTC, SOL price moves made the pool ${usd(p.unhedgedPnlUsd)} unhedged; ` +
      `the hedge made ${usd(p.hedgePnlUsd)} (price ${usd(p.hedgePricePnlUsd)}, funding ${usd(p.fundingUsd)}, fees ${usd(p.feesUsd)}), ` +
      `so the hedged pool is at ${usd(p.hedgedPnlUsd)}.` +
      (p.hedgedPnlUsd < p.unhedgedPnlUsd
        ? p.hedgePricePnlUsd < 0 && p.unhedgedPnlUsd > 0
          ? " Hedging has cost money so far: SOL moved in the pool's favour, and the hedge gave that up."
          : " Hedging has cost money so far, mostly fees and funding."
        : ""),
  );
  if (h.fundingRateAnnual !== null) {
    out.push(`Phoenix funding is ${(h.fundingRateAnnual * 100).toFixed(1)}% a year; ${h.fundingRateAnnual > 0 ? "a short hedge is paid" : "a short hedge pays"} while that holds.`);
  }
  return out.join(" ");
}
