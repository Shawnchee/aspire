// Aspire MCP server: tools over the Aspire public API (reads plus RFQ quotes). No tool signs or sends a transaction.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { AspireClient, AspireApiError, type Quote, type RfqQuote, type Board } from "@aspire/sdk";

export const DEFAULT_API_URL = "http://127.0.0.1:8787";

const NOTE =
  "All numbers come from deterministic rules (Black-Scholes pricer, pool caps, band rebalancing), not from an LLM. " +
  "The hedge is SIMULATED at Phoenix mainnet live prices (mode: \"simulated\"); no mainnet transactions are sent. Options live on Solana devnet.";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const json = (v: unknown) => JSON.stringify(v, null, 2);
const usd = (x: number) => `$${x.toFixed(2)}`;
const sol = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(4)} SOL`;

async function run(fn: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await fn();
  } catch (e) {
    const msg = e instanceof AspireApiError ? e.message : `Aspire tool error: ${(e as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}

export function quoteLine(q: Quote): string {
  const opt = `${q.size} SOL ${q.side} @ $${q.strike}`;
  if (!q.accepted) return `Pool would NOT take ${opt}: ${q.reasons.join("; ") || "rejected"}.`;
  return (
    `Pool would pay ${usd(q.premiumUsd)} for ${opt} (fair ${usd(q.fairPremiumUsd)}${q.capped ? ", capped" : ""}, IV ${(q.iv * 100).toFixed(1)}%, spot ${usd(q.spot)}); ` +
    `pool delta ${sol(q.poolDeltaChangeSol)}, simulated hedge ${sol(q.hedgeChangeSol)}.`
  );
}

export function rfqLine(q: RfqQuote): string {
  const r = q.request;
  const what = `${r.direction} ${r.size} SOL ${r.structure.replace("_", " ")}${r.type ? ` (${r.type}s)` : ""} ${r.strikes.join("/")}`;
  const prem = q.netPremiumUsd >= 0 ? `you pay ${usd(q.netPremiumUsd)}` : `you receive ${usd(-q.netPremiumUsd)}`;
  const bound = (x: number | null) => (x === null ? "unbounded" : usd(x));
  return (
    `RFQ ${q.id} (firm until ${new Date(q.expiresAt).toISOString()}): ${what}: ${prem} (fair ${usd(q.fairNetPremiumUsd)}). ` +
    `Max gain ${bound(q.maxGainUsd)}, max loss ${bound(q.maxLossUsd)}, breakevens ${q.breakevens.map(usd).join(", ") || "none"}. ` +
    `Your delta ${sol(q.requesterDeltaSol)}; Aspire hedges ${sol(q.hedge.perpSol)} SOL-PERP on Phoenix (simulated). ` +
    `${q.execution.onchain ? "Executable on devnet." : `Not executable on-chain: ${q.execution.reason}.`}`
  );
}

export function boardLine(b: Board): string {
  const cells = [...b.puts, ...b.calls];
  const signed = cells.filter((c) => c.quote).length;
  const row = (c: Board["puts"][number]) =>
    `${c.type} ${usd(c.strike)}: ${c.pricePerSolUsd === null ? "unpriced" : `you receive ${usd(c.pricePerSolUsd)} per SOL`}` +
    (c.quote
      ? ` (signed, take ${c.minSize} to ${c.maxSize} SOL, ${usd(c.remainingUsd)} of ${usd(c.capUsd)} liquidity left, firm until ${new Date(c.quote.validUntil).toISOString()})`
      : ` (not takeable: ${c.reasons.join("; ") || "no reason given"})`);
  return (
    `Board for ${new Date(b.expiry * 1000).toISOString()}, spot ${usd(b.spot)}, signer ${b.signer}: ${signed}/${cells.length} strikes have signed liquidity (${usd(b.liquidityUsd)} of notional per strike, price must stay within ${b.maxDriftBps / 100}% of spot at signing).` +
    `${b.notice ? ` Notice: ${b.notice}.` : ""}\n` +
    cells.map(row).join("\n")
  );
}

export function createServer(opts: { apiUrl?: string; client?: AspireClient } = {}): McpServer {
  const client = opts.client ?? new AspireClient({ baseUrl: opts.apiUrl ?? process.env.ASPIRE_API_URL ?? DEFAULT_API_URL });
  const server = new McpServer({ name: "aspire", version: "0.1.0" });

  server.registerTool(
    "get_quote",
    {
      title: "Aspire option quote",
      description:
        "Quote the premium Aspire's options pool (Solana devnet) would pay to buy a SOL put or call now, whether it would accept it, " +
        "and the delta it adds to the pool and the hedge. " + NOTE,
      inputSchema: {
        side: z.enum(["put", "call"]).describe("Option side"),
        strike: z.number().positive().describe("Strike in USD"),
        size: z.number().positive().describe("Size in SOL"),
        expiry_unix_secs: z.number().int().positive().describe("Expiry as unix seconds"),
      },
      annotations: READ_ONLY,
    },
    ({ side, strike, size, expiry_unix_secs }) =>
      run(async () => {
        const q = await client.quote({ side, strike, size, expiry: expiry_unix_secs });
        return { content: [{ type: "text", text: `${quoteLine(q)}\n\n${json(q)}` }] };
      }),
  );

  server.registerTool(
    "request_rfq",
    {
      title: "Aspire RFQ (option structures)",
      description:
        "Get a firm 30-second quote from Aspire for a SOL option structure: vanilla, vertical spread, butterfly, condor or iron condor. " +
        "Returns per-leg prices, net premium, max gain/loss, breakevens, delta and the Phoenix perp hedge Aspire would run. " +
        "Only a vanilla the requester sells can execute on-chain (devnet); other structures are quote and risk only. Signs nothing. " + NOTE,
      inputSchema: {
        structure: z.enum(["vanilla", "vertical", "butterfly", "condor", "iron_condor"]).describe("Structure"),
        type: z.enum(["put", "call"]).optional().describe("Option type (omit for iron_condor)"),
        strikes: z.array(z.number().positive()).min(1).max(4).describe("Ascending USD strikes: vanilla 1, vertical 2, butterfly 3 (equal wings), condor/iron_condor 4"),
        expiry_unix_secs: z.number().int().positive().describe("Expiry as unix seconds"),
        size: z.number().positive().describe("SOL per structure"),
        direction: z.enum(["buy", "sell"]).optional().describe("buy (default) holds the legs as listed; sell flips every leg"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    ({ structure, type, strikes, expiry_unix_secs, size, direction }) =>
      run(async () => {
        const q = await client.rfq({ structure, type, strikes, expiry: expiry_unix_secs, size, direction });
        return { content: [{ type: "text", text: `${rfqLine(q)}\n\n${json(q)}` }] };
      }),
  );

  server.registerTool(
    "get_board",
    {
      title: "Aspire standing quote board",
      description:
        "Standing board of 'sell to the pool' liquidity for SOL puts (below spot) and calls (above spot) at one listed expiry. Each strike the pool would take carries a quote " +
        "signed by Aspire's quote key: one price per SOL and a liquidity cap (about 20 USDC of notional per strike), valid about 120 s. Many wallets can take it, at any size from minSize to maxSize, until the strike's liquidity is used. " +
        "The worker honours the signed price off-chain; the on-chain program does not check the signature. Take some by passing a cell's `quote` and `signature` from the JSON, plus a size, to take_board_quote. " +
        "Without an expiry, the one with the most takeable cells is used. Refused or unpriced cells carry the reason. Use request_rfq for custom structures. " + NOTE,
      inputSchema: {
        expiry_unix_secs: z.number().int().positive().optional().describe("Listed expiry as unix seconds (default: the listed expiry with the most takeable cells)"),
      },
      annotations: READ_ONLY,
    },
    ({ expiry_unix_secs }) =>
      run(async () => {
        const b = await client.board({ expiry: expiry_unix_secs });
        return { content: [{ type: "text", text: `${boardLine(b)}\n\n${json(b)}` }] };
      }),
  );

  const signedQuote = z.object({
    v: z.literal(2), quoteId: z.string(), asset: z.literal("SOL"), type: z.enum(["put", "call"]), strike: z.number().positive(),
    expiry: z.number().int().positive(), direction: z.literal("sell"), pricePerSolUsd: z.number().positive(), minSize: z.number().positive(), maxSize: z.number().positive(),
    capNotionalUsd: z.number().positive(), spotAtSign: z.number().positive(), validUntil: z.number().int().positive(), signer: z.string(),
  });

  server.registerTool(
    "take_board_quote",
    {
      title: "Take a signed Aspire board quote",
      description:
        "Take part of a signed board quote's liquidity at exactly its signed price per SOL (no re-pricing). Pass the `quote` object and `signature` exactly as get_board returned them, and a `size` in SOL. " +
        "Also pass `taker`, the wallet the plan is for (not proven by a wallet signature yet). Many wallets can take the same quote; each take uses up liquidity. Fails with 400 if the size is not a whole 0.01 within minSize..maxSize, 401 if the signature or any field is wrong, 410 if expired, " +
        "409 if the liquidity is used, SOL moved too far since signing, the wallet reached its share, or the pool cannot take it now. " +
        "Returns the devnet plan to create (the plan's minimum premium is the signed price in whole bps per day, rounded down; the note says so); signs nothing. " + NOTE,
      inputSchema: {
        quote: signedQuote.describe("The signed quote object from get_board"),
        signature: z.string().min(1).describe("Base58 signature from get_board"),
        taker: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).describe("Base58 public key of the wallet that will create the plan"),
        size: z.number().positive().describe("SOL to sell, a whole number of 0.01 within the quote's minSize and maxSize"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    ({ quote, signature, taker, size }) =>
      run(async () => {
        const a = await client.takeBoard({ quote, signature, taker, size });
        const p = a.next.plan;
        return { content: [{ type: "text", text: `Taken at the signed price: you receive ${usd(a.premiumUsd)} for ${p.size} SOL ${a.quote.type} ${usd(p.strike)}. ${usd(a.remainingUsd)} of liquidity is left at this strike. Next on devnet: a ${p.side} plan at ${usd(p.strike)} for ${p.size} SOL (min premium ${p.minPremiumBpsPerDay} bps/day). ${a.next.priceNote} ${a.next.note}\n\n${json(a)}` }] };
      }),
  );

  server.registerTool(
    "pool_risk",
    {
      title: "Aspire pool risk",
      description: "Read the options pool's net SOL delta right now: free WSOL, receivables, each open option leg and the hedge target. " + NOTE,
      annotations: READ_ONLY,
    },
    () =>
      run(async () => {
        const r = await client.risk();
        const line =
          `Pool delta ${sol(r.deltaSol)} (${usd(r.deltaUsd)}) at spot ${usd(r.spot)}, ${r.legs.length} open leg(s); ` +
          `hedge target ${sol(r.target.targetSol)}${r.target.capped ? " (capped)" : ""}${r.complete ? "" : "; INCOMPLETE read"}` +
          `${r.warnings.length ? `; warnings: ${r.warnings.join("; ")}` : ""}.`;
        return { content: [{ type: "text", text: `${line}\n\n${json(r)}` }] };
      }),
  );

  server.registerTool(
    "hedge_status",
    {
      title: "Aspire hedge status (simulated)",
      description:
        "Read the SOL-PERP hedge keeper: position, net delta, limits, halt state and P&L (hedged vs unhedged, funding, fees). " + NOTE,
      annotations: READ_ONLY,
    },
    () =>
      run(async () => {
        const h = await client.hedgeStatus();
        const line =
          `[${h.mode.toUpperCase()} at ${h.venue}] hedge ${sol(h.position.sizeSol)} ${h.symbol}-PERP, mark ${usd(h.mark)}; ` +
          `pool ${sol(h.poolDeltaSol)}, net ${sol(h.netDeltaSol)}; hedged P&L ${usd(h.pnl.hedgedPnlUsd)} vs unhedged ${usd(h.pnl.unhedgedPnlUsd)}` +
          `${h.halted ? `; HALTED: ${h.haltReason ?? "unknown"}` : ""}${h.killSwitch ? "; KILL SWITCH ON" : ""}.`;
        return { content: [{ type: "text", text: `${line}\n\n${json(h)}` }] };
      }),
  );

  server.registerTool(
    "risk_summary",
    {
      title: "Aspire risk summary",
      description:
        "Plain-English summary of pool risk and the hedge, built by a deterministic template from the same numbers as pool_risk and hedge_status. " + NOTE,
      annotations: READ_ONLY,
    },
    () =>
      run(async () => {
        const s = await client.summary();
        return { content: [{ type: "text", text: `${s.text}\n\n(Hedge is simulated at Phoenix mainnet prices.)` }] };
      }),
  );

  return server;
}
