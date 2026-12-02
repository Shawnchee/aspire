// Black (r = 0) delta, built on the Aspire pricer's normCdf so pricing and risk share one model.
import { normCdf, type OptType } from "../pricer/bs.js";

/** Delta per unit of underlying. T in years. At or past expiry (or zero vol) it is the intrinsic step: 1/0 call, -1/0 put. */
export function blackDelta(type: OptType, F: number, K: number, T: number, sigma: number): number {
  if (T <= 0 || sigma <= 0) {
    if (type === "call") return F > K ? 1 : 0;
    return F < K ? -1 : 0;
  }
  const sd = sigma * Math.sqrt(T);
  const d1 = (Math.log(F / K) + 0.5 * sd * sd) / sd;
  return type === "call" ? normCdf(d1) : normCdf(d1) - 1;
}
