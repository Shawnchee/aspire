// Aspire MCP server: read-only tools over the Aspire public API. No tool sends a transaction.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { AspireClient, AspireApiError, type Quote } from "@aspire/sdk";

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

export function createServer(opts: { apiUrl?: string; client?: AspireClient } = {}): McpServer {
  const client = opts.client ?? new AspireClient({ baseUrl: opts.apiUrl ?? process.env.ASPIRE_API_URL ?? DEFAULT_API_URL });
  const server = new McpServer({ name: "aspire", version: "0.1.0" });

  server.registerTool(
    "get_quote",
    {
      title: "Aspire option quote",
      description:
        "Quote the premium Aspire's options pool (Bide, Solana devnet) would pay to buy a SOL put or call now, whether it would accept it, " +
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
