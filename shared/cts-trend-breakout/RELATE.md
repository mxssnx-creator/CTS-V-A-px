# Independent Relate and trailing

Use the shared execution processor with sizing `relate` to replace the fixed increment and with trailing `auto` to evaluate exits. Both are optional. To layer Relate over a separate sizing policy through the JavaScript API, pass `relate: true` and that sizing name. The 2× limit applies to the Relate overlay. Keep the final combined allocation inside the account's own risk limits. No order is sent by these modules.

```sh
node pipeline.mjs reference relate set reference auto < cycles.jsonl
node relate-study.mjs candles 2880 > comparison.json
node --test *.test.mjs
```

## Sizing

Supply a separate pipeline per account, exchange and cost model. Use distinct nonempty string meta.set and meta.lane identities for different brackets and external lanes. A missing lane means the default lane. Symbol, side, family, range and mode remain distinct. Within a StageBook each qualifying path, including Final 12 and Final 24, owns its history. Equal prefixes share immutable snapshots. A later split preserves pending entries and the loss step seen at open. StageBook.inspect with all four keys shows the current plan, settlements, pending IDs and losses. Direct ExecutionMirror calls represent a single qualified lane per identity.

Each lane starts at unit size. A net loss increases the counter, a flat return leaves it unchanged and a gain resets it. Every twelve or more settlements, on the next winning close, evaluate up to 36 prior observations. Freeze the choice during a run. Evaluate 5%, 10%, 20%, 40% and 60% of base per additional loss with 0–6 delayed steps. Delay holds base size during the first steps. Active skip shadows those positions without funding their allocation. Both use one base unit on the first enabled step. A skipped lane still observes the original result. Sizes are capped at two units. Matched halves must both improve net, historical PF must improve and exceed 1.05, retention must reach 60%, and realized drawdown cannot exceed 125% of reference. These historical conditions cannot guarantee future performance.

The factor sent to the mirror averages the currently passing path allocations for one source order. A set's outcomes never train a different set. Simultaneous alternatives for the same symbol, side and minute share one budget in the offline comparison. The caller handles allocation across distinct live source orders. The older cohort sizing in Relations and end-study is retained for reproducing prior studies. Use relate-study for the new path-level comparison.

## Trailing

Choose off, auto, tight, short, medium, wide, runner, scratch or protect. Each set's selector compares exits after the original close, with 12–36 matched outcomes. It requires two changed trades, nonnegative improvement in both halves, a positive drawdown-adjusted score and gains exceeding losses. It can select off. Early defense modes can close at a net loss. A completed candle can tighten the stop only for the next candle. A gap through the stop uses the adverse open. Intrabar ambiguity uses the stop before a profit target.

Provide entryPrice and fractional round-trip cost on each open, then candles as an array of {source, bar} with complete contiguous one-minute OHLC bars from entry through the original exit. Timestamps are epoch milliseconds at bar open. Cycle time must be at or after bar end. The stops array reports proposed updates or modeled triggers. Only confirmed fills affect live results. Continue the shadow stream even after a venue exit. Alternatively omit entryPrice and provide net trailingReturns by profile on each original close. The original signed net return continues to drive stage validation. Relate observes the selected modeled return after the original close.

## Comparison

The study accepts the transfer candle directory and scoring start index. Results compare fixed exits, Relate alone, seven fixed trailing profiles, automatic trailing alone and both automatic policies. Each uses the identical source opportunities and fees. Volumes, PF and closed-equity drawdown are calculated from budget-weighted outcomes. choices counts path-weighted decisions, which can greatly exceed unique orders. Historical tests did not demonstrate stable gains at higher costs. No live defaults or order routing are changed.
