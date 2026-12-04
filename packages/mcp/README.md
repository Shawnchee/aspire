# @aspire/mcp

Read-only stdio MCP server for Aspire, built on `@aspire/sdk`. Lets any agent quote an option against Aspire's devnet options pool, read pool risk and read hedge status. **No tool sends a transaction.**

> **The hedge is simulated** at Phoenix mainnet live prices (`mode: "simulated"`, `venue: "phoenix-mainnet-prices"`). No mainnet transactions. Every number comes from deterministic rules (Black-Scholes pricer, pool caps, band rebalancing), never from an LLM; the model only reads them.

## Tools

| Tool | Args | Returns |
|---|---|---|
| `get_quote` | `side` (`put`/`call`), `strike` (USD), `size` (SOL), `expiry_unix_secs` | one-line summary + `/v1/quote` JSON |
| `request_rfq` | `structure` (`vanilla`/`vertical`/`butterfly`/`condor`/`iron_condor`), `type`, `strikes`, `expiry_unix_secs`, `size`, `direction` | firm 30 s quote: legs, net premium, max gain/loss, breakevens, delta, Phoenix hedge; says if it is quote-only. Signs nothing |
| `pool_risk` | none | one-line summary + `/v1/risk` JSON |
| `hedge_status` | none | `[SIMULATED …]` summary + `/v1/hedge/status` JSON |
| `risk_summary` | none | `/v1/summary` text |

API errors (HTTP status + server `error`) come back as `isError` tool results.

## Config

`ASPIRE_API_URL` = worker base URL: hosted devnet `https://aspire-worker.onrender.com`, or local `http://127.0.0.1:8787` (the default).

### Claude Code

From the repo root (use `--silent`: pnpm's script banner on stdout would break the stdio protocol):

```bash
claude mcp add aspire -e ASPIRE_API_URL=https://aspire-worker.onrender.com -- pnpm --silent --dir "$PWD" --filter @aspire/mcp start
```

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "aspire": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/ABSOLUTE/PATH/TO/aspire", "--filter", "@aspire/mcp", "start"],
      "env": { "ASPIRE_API_URL": "https://aspire-worker.onrender.com" }
    }
  }
}
```

If Claude Desktop can't find `pnpm`, put its absolute path (`which pnpm`) in `command`.

## Test

```bash
pnpm --filter @aspire/mcp test   # in-memory MCP client against a fake HTTP API
```
