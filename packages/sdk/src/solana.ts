// Optional entry: `@aspire/sdk/solana`. Needs @solana/web3.js and @aspire/shared (workspace).
// The core entry (`@aspire/sdk`) does not import this file and stays dependency-free.
import { AspireClient } from "@aspire/shared";
import { Transaction, type Connection, type PublicKey } from "@solana/web3.js";

/**
 * Build an unsigned `take_round` transaction: `maker` takes (fills) an auction round on Aspire.
 * Includes idempotent USDC ATA creation for the plan owner and fee recipient (maker pays rent).
 * Sets feePayer = maker and a recent blockhash; the caller signs and sends.
 */
export async function takeRound(connection: Connection, programId: PublicKey, maker: PublicKey, round: PublicKey): Promise<Transaction> {
  const aspire = new AspireClient(connection, programId);
  const r = await aspire.fetchRound(round);
  const [p, asset, config] = await Promise.all([aspire.fetchPlan(r.plan), aspire.program.account.asset.fetch(r.asset), aspire.fetchConfig()]);
  const ixs = await aspire.takeRound(maker, round, r, p, asset, config.feeRecipient);
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
  return new Transaction({ feePayer: maker, blockhash, lastValidBlockHeight }).add(...ixs);
}
