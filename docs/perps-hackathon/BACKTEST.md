# Hedge backtest sweep

`mode: "simulated"`. Nothing here traded on mainnet. Prices and funding are Phoenix's real SOL history; fills and the options book are modelled. Data: [`backtest-sweep.json`](backtest-sweep.json) (every row, plus window, funding coverage, parameters, generation time and git commit). Regenerate: `pnpm --filter @aspire/worker exec tsx src/backtest/sweep.ts --json ../docs/perps-hackathon/backtest-sweep.json`.

Setup: 96 days (28 Aug to 1 Dec 2026). Each day at 08:00 UTC the pool buys a 1-day put and a 1-day call, 2% out of the money, 1 SOL each. The hedge rebalances hourly in 0.01 SOL lots, pays a 3.5 bps taker fee per trade and books Phoenix funding. 18 hedged configurations: IV multiplier {0.9, 1.0, 1.1} × band {0.05, 0.1, 0.2} SOL × hedge ratio {1, 0.5}. Every row is reported; none were dropped or tuned.

## Verdict

- **Overpaying for volatility is what loses money, not hedging.** In the default run the unhedged book loses $39.61 and hedging adds another $5.02. The unhedged result moves from −$1.52 to −$20.17 to −$39.61 as the IV proxy goes from 0.9× to 1.0× to 1.1× realised vol, a $38 swing. No hedge setting moves the result by more than about $6. Break-even sits near IV ≈ realised vol (about 57% here). The real pool buys at the venue bid, so the true IV paid is not 1.1× anything; treat the multiplier as an assumption, not a result.
- **Hedging cost money in 16 of 18 configurations, and fees are the cost.** Fees ran $1.78 to $7.74 per row. Funding was negligible (never more than $0.09 either way) because the hedge position is small and flips sign. Hedge price P&L (the hedge's own gains and losses, −$0.57 to +$3.63) is noisy and did not reliably cover fees.
- **The two rows that made money (ratio 0.5, band 0.2, at 1.0× and 1.1×; +$1.72 and +$1.32) did so on hedge price P&L, not on cheaper trading.** With 96 daily samples that is luck, not an edge. Do not read them as a recommendation.
- **Risk reduction is real and large.** A full hedge cut daily-P&L variance by 62% to 73%; a half hedge by 38% to 55%. A half hedge kept about three quarters of the variance reduction (51% against 69% at the default) for 43% of the fees ($3.17 against $7.34).
- **Best variance reduction per dollar:** by the numbers it is 0.9× / band 0.2 / ratio 0.5 (43.9% for $0.27, about 161 points per dollar), but that cost is tiny only because of +$1.66 of hedge price luck, so it is fragile. Among full hedges, band 0.1 and 0.2 were cheaper than band 0.05 at every IV multiplier ($2.12 to $5.47 against $5.02 to $5.62) for 1 to 8 points less variance reduction. Differences of $1 to $2 between bands are inside the noise of hedge price P&L, so a wider band is "somewhat cheaper", not "better".

## Results by IV multiplier

"Hedging net" = hedged P&L minus unhedged P&L (negative = hedging cost money). "Variance reduction" = 1 − (hedged daily std ÷ unhedged daily std)². Hedge price, funding and fees are hedge-leg P&L over the 96 days.

### IV multiplier 0.9 (avg IV paid 54.8%, unhedged −$1.52)

| Band (SOL) | Ratio | Hedged $ | Hedging net $ | Hedge price | Funding | Fees | Trades | Daily std (unh → hedged) | Variance reduction |
|---|---|---|---|---|---|---|---|---|---|
| 0.05 | 1 | −$7.14 | −$5.62 | +$2.18 | −$0.05 | −$7.74 | 1,389 | $1.15 → $0.60 | 73.2% |
| 0.1 | 1 | −$5.35 | −$3.83 | +$3.00 | −$0.06 | −$6.77 | 885 | $1.15 → $0.62 | 71.2% |
| 0.2 | 1 | −$6.99 | −$5.47 | −$0.28 | −$0.09 | −$5.11 | 435 | $1.15 → $0.66 | 67.4% |
| 0.05 | 0.5 | −$3.64 | −$2.12 | +$1.27 | −$0.03 | −$3.36 | 871 | $1.15 → $0.78 | 54.9% |
| 0.1 | 0.5 | −$4.66 | −$3.15 | −$0.57 | −$0.04 | −$2.54 | 430 | $1.15 → $0.79 | 53.5% |
| 0.2 | 0.5 | −$1.79 | −$0.27 | +$1.66 | −$0.04 | −$1.90 | 204 | $1.15 → $0.86 | 43.9% |

### IV multiplier 1.0 (avg IV paid 60.9%, unhedged −$20.17)

| Band (SOL) | Ratio | Hedged $ | Hedging net $ | Hedge price | Funding | Fees | Trades | Daily std (unh → hedged) | Variance reduction |
|---|---|---|---|---|---|---|---|---|---|
| 0.05 | 1 | −$25.68 | −$5.51 | +$2.09 | −$0.05 | −$7.55 | 1,367 | $1.16 → $0.62 | 71.5% |
| 0.1 | 1 | −$23.83 | −$3.66 | +$2.96 | −$0.06 | −$6.56 | 861 | $1.16 → $0.64 | 70.0% |
| 0.2 | 1 | −$23.89 | −$3.72 | +$1.39 | −$0.09 | −$5.03 | 426 | $1.16 → $0.69 | 64.4% |
| 0.05 | 0.5 | −$21.81 | −$1.64 | +$1.68 | −$0.03 | −$3.28 | 863 | $1.16 → $0.80 | 52.9% |
| 0.1 | 0.5 | −$22.13 | −$1.96 | +$0.58 | −$0.04 | −$2.50 | 425 | $1.16 → $0.82 | 50.8% |
| 0.2 | 0.5 | −$18.44 | +$1.72 | +$3.63 | −$0.04 | −$1.87 | 199 | $1.16 → $0.89 | 41.0% |

### IV multiplier 1.1 (avg IV paid 67.0%, unhedged −$39.61)

| Band (SOL) | Ratio | Hedged $ | Hedging net $ | Hedge price | Funding | Fees | Trades | Daily std (unh → hedged) | Variance reduction |
|---|---|---|---|---|---|---|---|---|---|
| 0.05 (default) | 1 | −$44.64 | −$5.02 | +$2.37 | −$0.05 | −$7.34 | 1,350 | $1.17 → $0.65 | 69.2% |
| 0.1 | 1 | −$43.05 | −$3.44 | +$2.99 | −$0.05 | −$6.37 | 847 | $1.17 → $0.66 | 68.0% |
| 0.2 | 1 | −$41.73 | −$2.12 | +$2.90 | −$0.07 | −$4.94 | 422 | $1.17 → $0.73 | 61.6% |
| 0.05 | 0.5 | −$41.67 | −$2.06 | +$1.14 | −$0.03 | −$3.17 | 839 | $1.17 → $0.82 | 51.2% |
| 0.1 | 0.5 | −$40.37 | −$0.76 | +$1.75 | −$0.04 | −$2.47 | 421 | $1.17 → $0.85 | 46.9% |
| 0.2 | 0.5 | −$38.29 | +$1.32 | +$3.15 | −$0.05 | −$1.78 | 193 | $1.17 → $0.92 | 38.4% |

## Where the money went (default row: 1.1× IV, band 0.05, ratio 1)

| Item | $ |
|---|---|
| Option premium paid (avg IV 67.0%) | −113.71 |
| Option payoff received (SOL realised 56.8% on average) | +74.10 |
| **Unhedged P&L** | **−39.61** |
| Hedge price P&L | +2.37 |
| Funding | −0.05 |
| Taker fees (1,350 trades) | −7.34 |
| **Hedging net** | **−5.02** |
| **Hedged P&L** | **−44.64** |

89% of the hedged loss is the options book losing to its own premium; 11% is the cost of the hedge, almost all of it fees. Daily std fell from $1.17 to $0.65.

## Variance reduction against hedging cost

Each point is one hedged configuration. Colour is the IV multiplier, shape is the hedge ratio, the small label is the band. Points left of the grey line made money net.

<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 420" width="720" role="img" aria-label="Variance reduction versus hedging cost for each configuration" font-family="system-ui,sans-serif" font-size="12">
<rect width="720" height="420" fill="#fff"/>
<line x1="60" x2="700" y1="360.0" y2="360.0" stroke="#e5e5e5"/><text x="52" y="364.0" text-anchor="end" fill="#555">30%</text>
<line x1="60" x2="700" y1="294.0" y2="294.0" stroke="#e5e5e5"/><text x="52" y="298.0" text-anchor="end" fill="#555">40%</text>
<line x1="60" x2="700" y1="228.0" y2="228.0" stroke="#e5e5e5"/><text x="52" y="232.0" text-anchor="end" fill="#555">50%</text>
<line x1="60" x2="700" y1="162.0" y2="162.0" stroke="#e5e5e5"/><text x="52" y="166.0" text-anchor="end" fill="#555">60%</text>
<line x1="60" x2="700" y1="96.0" y2="96.0" stroke="#e5e5e5"/><text x="52" y="100.0" text-anchor="end" fill="#555">70%</text>
<line x1="60" x2="700" y1="30.0" y2="30.0" stroke="#e5e5e5"/><text x="52" y="34.0" text-anchor="end" fill="#555">80%</text>
<line x1="60.0" x2="60.0" y1="30" y2="360" stroke="#f0f0f0"/><text x="60.0" y="376" text-anchor="middle" fill="#555">−$3</text>
<line x1="124.0" x2="124.0" y1="30" y2="360" stroke="#f0f0f0"/><text x="124.0" y="376" text-anchor="middle" fill="#555">−$2</text>
<line x1="188.0" x2="188.0" y1="30" y2="360" stroke="#f0f0f0"/><text x="188.0" y="376" text-anchor="middle" fill="#555">−$1</text>
<line x1="252.0" x2="252.0" y1="30" y2="360" stroke="#888"/><text x="252.0" y="376" text-anchor="middle" fill="#555">$0</text>
<line x1="316.0" x2="316.0" y1="30" y2="360" stroke="#f0f0f0"/><text x="316.0" y="376" text-anchor="middle" fill="#555">$1</text>
<line x1="380.0" x2="380.0" y1="30" y2="360" stroke="#f0f0f0"/><text x="380.0" y="376" text-anchor="middle" fill="#555">$2</text>
<line x1="444.0" x2="444.0" y1="30" y2="360" stroke="#f0f0f0"/><text x="444.0" y="376" text-anchor="middle" fill="#555">$3</text>
<line x1="508.0" x2="508.0" y1="30" y2="360" stroke="#f0f0f0"/><text x="508.0" y="376" text-anchor="middle" fill="#555">$4</text>
<line x1="572.0" x2="572.0" y1="30" y2="360" stroke="#f0f0f0"/><text x="572.0" y="376" text-anchor="middle" fill="#555">$5</text>
<line x1="636.0" x2="636.0" y1="30" y2="360" stroke="#f0f0f0"/><text x="636.0" y="376" text-anchor="middle" fill="#555">$6</text>
<line x1="700.0" x2="700.0" y1="30" y2="360" stroke="#f0f0f0"/><text x="700.0" y="376" text-anchor="middle" fill="#555">$7</text>
<text x="380.0" y="396" text-anchor="middle" fill="#222">Hedging cost = unhedged P&amp;L minus hedged P&amp;L (96 days, 1 SOL book); left of the grey line the hedge made money</text>
<text transform="translate(16 195.0) rotate(-90)" text-anchor="middle" fill="#222">Daily-P&amp;L variance reduction</text>
<circle cx="611.5" cy="74.6" r="6" fill="#2a7ab8" fill-opacity="0.85"/>
<text x="620.5" y="78.6" fill="#444" font-size="10">0.05</text>
<circle cx="497.3" cy="88.4" r="6" fill="#2a7ab8" fill-opacity="0.85"/>
<text x="506.3" y="92.4" fill="#444" font-size="10">0.1</text>
<circle cx="602.4" cy="113.3" r="6" fill="#2a7ab8" fill-opacity="0.85"/>
<text x="611.4" y="117.3" fill="#444" font-size="10">0.2</text>
<rect x="382.3" y="190.5" width="11" height="11" fill="#2a7ab8" fill-opacity="0.85"/>
<text x="396.8" y="200.0" fill="#444" font-size="10">0.05</text>
<rect x="447.8" y="199.5" width="11" height="11" fill="#2a7ab8" fill-opacity="0.85"/>
<text x="462.3" y="209.0" fill="#444" font-size="10">0.1</text>
<rect x="264.0" y="262.4" width="11" height="11" fill="#2a7ab8" fill-opacity="0.85"/>
<text x="278.5" y="271.9" fill="#444" font-size="10">0.2</text>
<circle cx="604.9" cy="86.2" r="6" fill="#c98a00" fill-opacity="0.85"/>
<text x="613.9" y="90.2" fill="#444" font-size="10">0.05</text>
<circle cx="486.1" cy="95.7" r="6" fill="#c98a00" fill-opacity="0.85"/>
<text x="495.1" y="99.7" fill="#444" font-size="10">0.1</text>
<circle cx="489.9" cy="132.8" r="6" fill="#c98a00" fill-opacity="0.85"/>
<text x="498.9" y="136.8" fill="#444" font-size="10">0.2</text>
<rect x="351.4" y="203.4" width="11" height="11" fill="#c98a00" fill-opacity="0.85"/>
<text x="365.9" y="212.9" fill="#444" font-size="10">0.05</text>
<rect x="372.0" y="217.0" width="11" height="11" fill="#c98a00" fill-opacity="0.85"/>
<text x="386.5" y="226.5" fill="#444" font-size="10">0.1</text>
<rect x="136.2" y="281.9" width="11" height="11" fill="#c98a00" fill-opacity="0.85"/>
<text x="150.7" y="291.4" fill="#444" font-size="10">0.2</text>
<circle cx="573.5" cy="101.2" r="6" fill="#b83a3a" fill-opacity="0.85"/>
<text x="582.5" y="105.2" fill="#444" font-size="10">0.05</text>
<circle cx="472.1" cy="109.4" r="6" fill="#b83a3a" fill-opacity="0.85"/>
<text x="481.1" y="113.4" fill="#444" font-size="10">0.1</text>
<circle cx="387.8" cy="151.6" r="6" fill="#b83a3a" fill-opacity="0.85"/>
<text x="396.8" y="155.6" fill="#444" font-size="10">0.2</text>
<rect x="378.2" y="214.4" width="11" height="11" fill="#b83a3a" fill-opacity="0.85"/>
<text x="392.7" y="223.9" fill="#444" font-size="10">0.05</text>
<rect x="295.1" y="242.8" width="11" height="11" fill="#b83a3a" fill-opacity="0.85"/>
<text x="309.6" y="252.3" fill="#444" font-size="10">0.1</text>
<rect x="162.2" y="298.9" width="11" height="11" fill="#b83a3a" fill-opacity="0.85"/>
<text x="176.7" y="308.4" fill="#444" font-size="10">0.2</text>
<rect x="492" y="28" width="200" height="104" fill="#fff" stroke="#ddd"/>
<circle cx="506" cy="44" r="5" fill="#2a7ab8"/><text x="518" y="48" fill="#222">ivMult 0.9</text>
<circle cx="506" cy="60" r="5" fill="#c98a00"/><text x="518" y="64" fill="#222">ivMult 1.0</text>
<circle cx="506" cy="76" r="5" fill="#b83a3a"/><text x="518" y="80" fill="#222">ivMult 1.1</text>
<circle cx="506" cy="96" r="5" fill="#777"/><text x="518" y="100" fill="#222">ratio 1 (full hedge)</text>
<rect x="501" y="107" width="10" height="10" fill="#777"/><text x="518" y="116" fill="#222">ratio 0.5 (half hedge)</text>
<text x="500" y="131" fill="#555" font-size="10">small label = band (SOL)</text>
</svg>

## Limits

- **IV is a proxy.** There is no historical implied vol for Phoenix SOL options. Premium = Black price at trailing 7-day realised vol × the multiplier. The multiplier is the biggest driver of the result and it is assumed, not measured. The real pool buys at the venue bid, which this does not model.
- **Funding coverage.** Phoenix `getFundingRateHistory` supports `startTime`/`endTime` (milliseconds) and up to 5,000 points per call. We fetched 2,501 hourly points, 2026-08-20 12:00 to 2026-12-02 16:00 UTC, which covers 2,304 of 2,304 backtest hours (100%). An earlier version of this backtest read only the last 168 points and read a basis-point field as percent, so its funding figure (+$0.97) was wrong; the corrected figure is −$0.05.
- **One asset, one schedule.** SOL only; one daily 08:00 UTC 1-day 2% OTM put + call, 1 SOL; 0.01 SOL lots. Black model with zero rates. The escrowed WSOL of a put is left out.
- **Simulated fills.** The hedge trades at hourly candle (mark) closes plus the 3.5 bps taker fee. No spread, slippage, queueing, outages or position caps beyond the lot size. Moves inside an hour are invisible to both the hedge and the payoff.
- **One regime, 96 daily samples.** SOL fell from about $109 to $74 over the window. Variance reduction and fee drag are likely to carry over; the sign of hedge price P&L and of net P&L is not. Past results do not predict future ones.
