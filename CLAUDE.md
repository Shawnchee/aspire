# Aspire: Solana "Perps and Prediction Markets" hackathon

Aspire keeps Bide's options pool delta-neutral with a SOL-PERP hedge on **Phoenix** (mainnet). It exposes the pool as infrastructure: a quote API, a TypeScript SDK and an MCP server. Options stay on **devnet**. The hedge is **real but small, on mainnet**. Label that split everywhere.

Submissions close **Tue 8 Dec 2026, 4:00 pm ET** (21:00 UTC; Wed 5 am MYT).

## Read first
- `docs/perps-hackathon/PRD.md` is the spec and decides scope. If something isn't in it, ask before building it. Update its day plan (section 8) at the end of each day: done, slipped, why.
- `docs/perps-hackathon/KICKOFF.md` is the build brief: rules and order of work.
- `ARCHITECTURE.md` describes how Bide (the base) works: program, pool, worker loops, pricer.
- `HACKATHON.md`, `SPEC.md`, `BUILD.md` and `HANDOFF.md` are **Bide history** (the TOKEN2049 entry). They are not the current plan.

## Rules
- **Only work after tag `pre-perps-hackathon` (`664074d`) is scored.** Build new modules (`worker/src/risk/`, `worker/src/phoenix/`, the hedge keeper, the SDK, the MCP server). Don't rewrite Bide. Keep a running "what's new" list for the README.
- **Real money:** ask the user before any mainnet transaction that moves funds (register, deposit, first order, raising caps). Hard caps live in code: max hedge notional $100, kill switch, dry-run by default.
- **No LLM in sizing or pricing.** AI is only for the MCP tools and plain-English risk summaries.
- **Honesty:** never fake data or tx links. If hedged loses to unhedged, show it. Mark anything unverified.
- **Commits:** small and scoped by subsystem (`feat(risk): …`, `feat(hedge): …`). **No Claude co-author trailer.** Don't push (no remote yet).
- Keep chat replies short. Lead with blockers.

## Facts checked on Day 0 (2026-12-02)
- Phoenix SOL market: symbol `SOL`, market `71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2`. One lot is 0.01 SOL. Taker fee is 3.5 bps. Funding settles hourly. API: `https://perp-api.phoenix.trade`. SDK: `@ellipsis-labs/rise` 0.11.x, built on `@solana/kit` (not web3.js v1). There is no devnet. The exchange reports `gated: true`.
- Bide pool PDA `3vY4n9WmQg7PR1W4HJb3zvKRHFevCDgGavdz7FE6u7Q6`. Its caps: open notional ≤ 40 USDC and spend ≤ 2 USDC per 24 h.

## Secrets (strict)
- Wallet keypairs live only in `keys/` (gitignored, chmod 600). Public keys are in `WALLETS.md`.
- Never print, log, copy, or commit a secret key, `.env`, or `.dev.vars`. Never hardcode keys or the Z.ai / RPC keys in code.
- Hosted secrets go in `wrangler secret put` (Cloudflare) / Vercel env vars, not files.
- Before every commit: confirm `git status` / `git diff --cached` shows no `keys/`, `.env*`, `.dev.vars`, and no key material in staged files (no gitleaks — user decision 2026-10-05).
