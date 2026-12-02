You are building **Aspire** for the Solana "Perps and Prediction Markets" hackathon. Submissions close **Tue 8 Dec 2026, 4:00 pm ET** (Wed 5 am MYT). Today is Wed 2 Dec.

## Read first
1. `docs/perps-hackathon/PRD.md`: the spec. It decides scope. If something isn't in it, ask before building it.
2. `ARCHITECTURE.md`: how Aspire's options program (the base) works: program, pool, worker loops, pricer.
3. `worker/src/` (especially `chain/`, `keeper/`, `pricer/bs.ts`, `makers/`), `packages/shared/`, `app/`.

`CLAUDE.md`, `HACKATHON.md`, `SPEC.md`, `BUILD.md` and `HANDOFF.md` describe the old TOKEN2049 entry. **First task:** rewrite `CLAUDE.md` for Aspire (keep its secrets section word for word) and mark the other four as history.

## What Aspire is
Aspire's pool buys options from users (`pool_take_round`). Aspire keeps that pool delta-neutral with a SOL-PERP hedge on **Phoenix** (mainnet), and exposes it as infrastructure: quote API, TypeScript SDK, MCP server. The Aspire UI is the first app using it. Options stay on **devnet**. The hedge is **real but small on mainnet**, and the split is labelled everywhere.

## Rules
- **Only work after tag `pre-perps-hackathon` is scored.** Build new modules, don't rewrite the options program. Keep a running "what's new" list for the README.
- **Real money:** ask me before any mainnet transaction that moves funds (deposits, first orders, raising caps). Hard caps live in code: max hedge notional $100, kill switch, dry-run as the default.
- **Secrets:** follow the secrets section of `CLAUDE.md`. Never print, log or commit keys or `.env`. Check `git diff --cached` before every commit.
- **No LLM in sizing or pricing.** AI is only for MCP tools and plain-English risk summaries.
- **Honesty:** never fake data or tx links. If hedged loses to unhedged, show it. Mark anything unverified.
- **Commits:** small and scoped by subsystem (`feat(risk): …`, `feat(hedge): …`). No Claude co-author trailer. Don't push: there's no remote yet.
- Keep chat replies short. Lead with blockers.

## Order of work
**Day 0, gates (report results before writing feature code):**
1. Phoenix docs (`docs.phoenix.trade`, `llms.txt`, Rise SDK `@ellipsis-labs/rise`, `github.com/Ellipsis-Labs/rise-public`): confirm SOL-PERP exists, its minimum order size, how wallets get access (there's an invite/whitelist status endpoint), and that register, deposit and market order work from Node with a plain keypair. Read only, no transactions.
2. Aspire devnet health: does the worker run locally, is the pool funded, can rounds still be opened and taken?
3. List what I must do by hand (Phoenix sign-up, funding the hedge wallet, copying `keys/` from `~/Desktop/projects/deeznuts/keys`).

**Then follow PRD section 8:**
- **Day 1:** risk engine (`worker/src/risk/`), pool net delta from reserves, open rounds and receivables, using `pricer/bs.ts`; unit tests. Read-only Phoenix client (`worker/src/phoenix/`).
- **Day 2:** Phoenix orders (after my OK). Hedge keeper loop in dry-run against the live devnet pool.
- **Day 3:** keeper live, ledger in Supabase (new migration), first real hedged rounds.
- **Day 4:** `/hedge` page in `app/`, quote API, SDK package.
- **Day 5:** MCP server, risk summary, README with a real-run table and both explorers, demo script.

At the end of each day, update the PRD's day plan with what's done, what slipped and why.

Start with the `CLAUDE.md` rewrite and the Day 0 gates.
