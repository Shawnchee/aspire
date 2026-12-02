// Spot from the on-chain Pyth push feed (the account Aspire's open_round / take_round check). Used as the pricer's
// fallback when Hermes is unavailable (e.g. API key not entitled). Read-only.
import { PublicKey, type Connection } from "@solana/web3.js";
import { decodePriceUpdateV2 } from "./post.js";
import type { PythPrice } from "./hermes.js";

/** SOL/USD push feed on devnet (= Asset.spot_feed for SOL, checked 2026-12-02). Override with PYTH_PUSH_FEED_SOL. */
export const SOL_PUSH_FEED = process.env.PYTH_PUSH_FEED_SOL ?? "7AviUf9nL62mcxNbQGKm4nKDQnPjswo6c5MX4D57HmyE";

export async function readPushFeed(connection: Connection, feed: string): Promise<PythPrice | undefined> {
  const info = await connection.getAccountInfo(new PublicKey(feed));
  if (!info) return undefined;
  const u = decodePriceUpdateV2(Buffer.from(info.data));
  const scale = 10 ** u.expo;
  return { price: Number(u.price) * scale, conf: Number(u.conf) * scale, publishTime: u.publishTime, expo: u.expo, raw: { price: u.price.toString(), conf: u.conf.toString() } };
}
