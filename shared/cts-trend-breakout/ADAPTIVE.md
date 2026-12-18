# Adaptive indications, offline research

Run from the repository root with Node 18 or newer.

```sh
node --test shared/cts-trend-breakout/*.test.mjs
node shared/cts-trend-breakout/replay.mjs ./candles results.json 72h adaptive
```

Supply one SYMBOL-USDT.json per symbol with an array of 4,320 contiguous closed UTC minute candles (timestamp in epoch milliseconds, open, high, low, close, volume). The last 24 hours score after 48 hours of history. Mode 48h takes 2,880 rows and warms up on the first day. Omit adaptive for the original 648 profiles. The adaptive suite scores four matched plain controls and ten independent research candidates. Each family uses either period 10 on 1/5/15 minutes or period 20 on 1/5/15/30 minutes. Only completed frames count. For a streaming consumer, call observeMinute once per symbol, addToBasket once for each current symbol, then adaptiveDirection for each profile. Retire old basket timestamps after evaluation.

- Acceleration requires an efficient path and a final-quarter move larger than the preceding segment.
- Relative strength compares signed recent returns against the same-minute mean of other symbols. It needs a confirming peer mean and 20% leadership.
- Expansion combines a prior-channel close breakout with relative volume, true range and path activity.
- Reclaim fades a one-sided sweep back inside the prior channel after an opposite move, following the slow trend.
- Adaptive uses reclaim in choppy paths, expansion in active conditions and acceleration otherwise.

The intraday momentum and reversal evidence in [Wen et al.](https://doi.org/10.1016/j.najef.2022.101733) motivated separate regimes. Thresholds are experimental. The replay uses the next open, stop-first ambiguity handling, four independent brackets and six directional Base windows. Long and short PF floors are 1.25 and 1.15 with optional inverse last PF 1.15. Costs are deducted once. Result keys encode profile index, range, side (0 short, 1 long), cost index and window index. Diagnostics count raw closes before Base. Missing result cells have no qualified settlements.

## Common replay evidence

BingX public BCH, SOL and XRP minute data from CTS-A-O docs/verification/strategy-features-20261111/public-bars-1m.json.gz. Five separate 72-hour blocks from 25 October 2026 UTC, scoring October 27, October 30, November 2, November 5 and November 8. Separate Binance USD-M check from CTS-A-O docs/micro-24-sim-2026-10-21/reproduction-feed.json.gz, October 18–19, scoring October 19. Each row pools gains and losses of closed post-Base lane entries. Coverage counts lane-folds with a qualifying settlement over all profile × symbol × direction × range × window × fold combinations including empty cells. Overlapping windows can count the same market move repeatedly. Net sums unit returns. DD is worst individual lane drawdown.

| Cohort at 11 bp | Coverage | Closes | PF | Net | DD | PF at 16 bp, requalified |
|---|---:|---:|---:|---:|---:|---:|
| BingX first three, new | 97/4320 | 194 | 0.519 | -0.41519 | 0.0242 | 0.476 |
| BingX final two, legacy 648 | 6599/186624 | 14387 | 0.553 | -18.43177 | 0.0386 | 0.447 |
| BingX final two, matched controls | 74/1152 | 169 | 0.410 | -0.32861 | 0.0268 | 0.240 |
| BingX final two, new | 89/2880 | 201 | 0.347 | -0.44482 | 0.0188 | 0.328 |
| BingX final two, expansion 10 | 7/288 | 17 | 1.146 | +0.00492 | 0.0073 | 0.886 |
| Binance 24 symbols, new | 168/11520 | 308 | 0.387 | -0.68071 | 0.0303 | 0.345 |
| Binance 24 symbols, expansion 10 | 29/1152 | 51 | 0.330 | -0.09834 | 0.0202 | 0.103 |

No promotion. Expansion 10 was marginal in the first three blocks (PF 1.002 on 20 closes) and failed stress and cross-market checks. Reclaim had no qualified settlements in the BingX blocks. This common comparison does not measure a project's native Main, Real, Exec, final Last-25 or exchange fills. No live defaults change.

## Independent staged replay

Use the same CLI with staged in place of adaptive. This runs the ten candidates plus two dedicated profiles each for Micro activity, Minimal pullback and Short breakout. Keys are profile index, range, side, cost index and fold. The historical control modes remain reproducible. Staged mode uses these exact grids in place of legacy windows and Last-25.

| Stage | Long | Short | Last |
|---|---|---|---|
| Base | 10,20,30,40,50 | 0,4,8,12,-4,-8 | 0 and ±1 through ±6 |
| Main and Real | 0,12,24 | same as Base | same as Base |
| Final | 12,24 | 0 | 0 |

Use a separate StageBook per source set and supply four PF floors. Call open with a strictly increasing numeric entry ID and positive notional. Call close once with net fractional return including costs. Repeated IDs are ignored. Overlapping positions settle in close order. Historical replay assumes a non-overlapping directional tape per set. Last uses the newest closes, Short immediately older ones and Long the oldest. Negative windows reverse gain and loss only for validation. A zero-only child passes its parent's entry without adding validation evidence. PF must exceed neutral and meet the floor in every enabled block. Equivalent paths share storage until their admissions diverge. Retention is 68/42/42/24 closes. Final decisions count both alternatives independently, with one simulated selection per source entry. This does not consolidate different source sets or place exchange orders.

Validation PF pools signed qualifying blocks. Settled PF pools later admitted net results, including losses. Floors in this replay are 1.05 Micro, 1.08 Minimal, 1.12 Short and 1.05 Low-Range at every stage. Figures below cover the two final BingX scoring days above at 11 bp. Counts are admission events over all lane evaluations including insufficient history. They are not counts of unique sets.

| Stage | Passed / evaluated | Validation PF | Settled PF |
|---|---:|---:|---:|
| Base | 27153 / 2921100 | 1.8073 | 0.5463 |
| Main | 110191 / 6353802 | 3.1515 | 0.5283 |
| Real | 315514 / 25784694 | 3.5260 | 0.5225 |
| Final | 265 / 631028 | 1.6432 | 0.4082 |

117 selected source trades settled at PF 0.5117 with summed unit net -0.14359. At 16 bp, 14 settled at 0.3658. The 24-symbol Binance check at 11 bp had 165 at 0.2438. No live promotion is supported. StageBook is a portable incremental engine connected to the offline replay. Legacy native services retain their own policies.

## Main-branch transfer screen

Run `node shared/cts-trend-breakout/transfer.mjs ./candles transfer-results.json` with the same 72-hour input. The array index in transfers.json is the source record ID. A transferred record is an offline candidate. Source selection was retrospective. Do not treat it as an independent return forecast.

- CTS-C main f4b3144, research-data/ctsc-post-base-performing-configs-20261208.json supplies 39 symbol, direction and fixed-bracket records also documented by CTS-A-O. Technical signals and the rolling accumulator are from CTS-C core. Special source adapters implement channel failure, inverse SAR, Bollinger turn and low-range patterns.
- CTS-H main 69f9732, examples/post-base-performing-configs.json supplies 35 symbol-specific RSI or Bollinger records with ATR target, cost minimum and stop ratio.
- The common candidates.json screen supplies 11 records, including the six Short sources listed in CTS-K-N lib/performing-project-indications.ts. CTS-C native-c-candidates.json supplies four more, evaluated with the common range brackets. Historical Base keys remain metadata. The signed grids replace them, so otherwise identical records can overlap. Do not sum those records into a funded book.

The transfer engine preserves the measured side and symbol where specified, using completed one-minute candles and next-open entries. It applies the new progression with the same floors as staged mode and 1.25 for wide. It does not import connection IDs, exchange settings, DCA or live order policies. Sources without a portable definition and supporting data are not inferred. No native-engine parity is asserted.
