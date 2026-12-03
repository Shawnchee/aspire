// Rules desk: opens rounds from fixed rules, no LLM. Same Desk interface as the agent desk, so the keeper is unchanged.
// Aspire's rule for this build: no LLM in sizing or pricing. Premiums always come from the pricer's price_grid cell.
//
// Rules, per plan and cycle:
//   - not active / paused → skip; nothing left to fill → stop (wheel in accumulate → flip).
//   - kind: put for buy plans and wheel-accumulate, call otherwise. Strike: the plan's price (exit price for wheel-exit).
//   - expiry: quick plans take the quick epoch in its auction window. Std plans pick the open epoch closest to a horizon set
//     by distance from spot: < 3% → 1.5 days, 3–8% → 7 days, > 8% → 21 days (within max_expiry_secs and horizon_end).
//   - size: everything left in the plan. auction_secs: 30 quick / 300 std. premium_start/floor: copied from the cell.
//   - a chain rejection is not retried by changing numbers: the retry returns skip with the error code.
import type { DeskFinal, DeskInput, DeskMemo, DeskResult, DeskStep, DeskTools, PlanView, QuantProposal } from "./types.js";
import type { Desk } from "./orchestrator.js";
import { memoHash, normalizeForMemo } from "./canonical.js";
import { renderCard } from "./card.js";
import { quickTargetExpiry } from "../keeper/plan.js";
import { DEFAULT_AUCTION_SECS } from "../keeper/schedule.js";

export const RULES_DESK_ID = "rules-v1";

const DAY = 86_400;

export function rulesHorizonSecs(distance: number): number {
  if (distance < 0.03) return 1.5 * DAY;
  if (distance <= 0.08) return 7 * DAY;
  return 21 * DAY;
}

export function createRulesDesk(tools: DeskTools, now: () => number = Date.now): Desk {
  async function decide(input: DeskInput): Promise<{ final: DeskFinal; plan: PlanView | null }> {
    if (input.chain_retry) return { final: { status: "skip", proposal: null, reason: `chain rejected the previous round (${input.chain_retry.error_code}); rules do not retry with new numbers` }, plan: null };
    const plan = await tools.get_plan({ plan_id: input.plan_id });
    const skip = (reason: string, status: DeskFinal["status"] = "skip"): DeskFinal => ({ status, proposal: null, reason });
    if (plan.status !== "active") return { final: skip(`plan is ${plan.status}`, "stop"), plan };
    if (plan.paused) return { final: skip("plan is paused"), plan };
    const remaining = BigInt(plan.size_total) - BigInt(plan.size_filled);
    if (remaining <= 0n) return { final: skip("plan size is filled", plan.side === "wheel" && plan.phase === "accumulate" ? "flip" : "stop"), plan };
    if (plan.active_round || plan.pending_settlement) return { final: skip("previous round not settled yet"), plan };

    const isPut = plan.side === "buy" || (plan.side === "wheel" && plan.phase === "accumulate");
    const strike = plan.side === "wheel" && plan.phase === "exit" ? plan.exit_strike : plan.target_strike;
    const nowS = Math.floor(now() / 1000);
    const latest = Math.min(nowS + plan.max_expiry_secs, plan.horizon_end);
    const epochs = plan.open_epochs.filter((e) => e.kind === (plan.quick ? "quick" : "std") && e.expiry > nowS && e.expiry <= latest).map((e) => e.expiry);

    let expiry: number | null = null;
    let horizon = 0;
    if (plan.quick) {
      const q = quickTargetExpiry(nowS);
      expiry = q !== null && q <= latest ? q : null;
      if (expiry === null) return { final: skip("no quick epoch in its auction window"), plan };
    } else {
      const spot = await tools.get_spot({ asset: plan.asset });
      const distance = Math.abs(Number(strike) - Number(spot.price)) / Number(spot.price);
      horizon = rulesHorizonSecs(distance);
      expiry = epochs.sort((a, b) => Math.abs(a - nowS - horizon) - Math.abs(b - nowS - horizon))[0] ?? null;
      if (expiry === null) return { final: skip("no open std epoch within the plan's expiry limits"), plan };
    }

    const size = remaining.toString();
    const grid = await tools.price_grid({ asset: plan.asset, kind: isPut ? "put" : "call", strikes: [strike], expiries: [expiry], size });
    const cell = grid.cells.find((c) => c.strike === strike && c.expiry === expiry) ?? grid.cells[0];
    if (!cell || cell.error) return { final: skip(`pricer could not price the round${cell?.error ? `: ${cell.error}` : ""}`), plan };
    // The program requires premium_floor > 0 (AuctionParamsInvalid). A strike far from spot near expiry prices to 0: skip, no doomed tx.
    if (BigInt(cell.premium_floor) <= 0n) return { final: skip("premium rounds to zero: strike is too far from spot for this expiry"), plan };

    const proposal: QuantProposal = {
      action: "open", strike, size, expiry, auction_secs: DEFAULT_AUCTION_SECS[plan.quick ? "Quick" : "Std"],
      premium_start: cell.premium_start, premium_floor: cell.premium_floor,
      rationale: `Rules desk (${RULES_DESK_ID}): ${isPut ? "put" : "call"} at the plan price ${Number(strike) / 1e6} USDC, full remaining size, ` +
        `expiry ${new Date(expiry * 1000).toISOString()}${plan.quick ? " (quick epoch)" : ` (closest to a ${horizon / DAY}-day horizon)`}. ` +
        `Premium ${Number(cell.premium_floor) / 1e6}–${Number(cell.premium_start) / 1e6} USDC from the pricer's price grid${cell.fair_iv ? ` (fair IV ${(cell.fair_iv * 100).toFixed(1)}%)` : ""}.`,
    };
    return { final: { status: "open", proposal, reason: "rules" }, plan };
  }

  async function runDesk(input: DeskInput, opts: { onStep?: (s: DeskStep) => unknown } = {}): Promise<DeskResult> {
    const startedAt = now();
    const steps: DeskStep[] = [{ step: "start", at: startedAt, detail: { desk: RULES_DESK_ID } }];
    let final: DeskFinal;
    let plan: PlanView | null = null;
    try {
      ({ final, plan } = await decide(input));
    } catch (e) {
      final = { status: "error", proposal: null, reason: (e as Error).message };
    }
    const memo = normalizeForMemo<DeskMemo>({
      inputs: { plan_id: input.plan_id, kind: input.kind, patience: input.patience ?? null, chain_retry: input.chain_retry ?? null },
      quant_proposal: [{ attempt: 1, trigger: input.chain_retry ? "chain_error" : "initial", proposal: final.proposal }],
      clef_answers: [],
      final,
      tool_traces: [],
      model_ids: { quant: RULES_DESK_ID, risk: [] },
      timestamps: { started_at: startedAt, finished_at: now() },
      provenance: {},
      outcomes_cited: null,
    });
    const h = memoHash(memo);
    steps.push({ step: "memo", at: now(), detail: { memo_hash: h.hex } });
    for (const s of steps) { try { await opts.onStep?.(s); } catch { /* progress sink errors never break a run */ } }
    const card = plan ? renderCard({ final, plan, traces: [], now_ms: now() }) : null;
    return { input, final, memo, memo_json: h.json, memo_hash: h.hash, memo_hash_hex: h.hex, steps, card, plan };
  }

  return {
    runDesk,
    retryWithChainError: (prev, errorCode, opts) => runDesk({ ...prev.input, chain_retry: { previous_memo_hash: prev.memo_hash_hex, error_code: errorCode, previous_proposal: prev.final.proposal! } }, opts),
  };
}
