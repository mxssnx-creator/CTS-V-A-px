# Stage and sizing experiments

Run with Node 18 or newer from the project root using the 72-hour closed-minute format described in ADAPTIVE.md.

```sh
node --test shared/cts-trend-breakout/*.test.mjs
node shared/cts-trend-breakout/coordination.mjs ./candles books.json
```

Each transfer record, symbol, direction and cost has its own study. The CLI writes raw results per record to preserve attribution. Each gate alternative reruns the signed Base, Main, Real and final 12/24 grid. The incremental StageBook remains available. The offline batch implementation groups identical admitted entry sequences and carries their multiplicity into the next evaluation. Each eligible source entry is selected once. Both implementations count only earlier settlements. Unit PF and size-weighted book PF are separate.

- Normal uses the specified grids only.
- Edge uses the lifetime parent-set PF gate from CTS-K-N lib/trade-simulation/last-n-stage-score.ts. The research preset needs 12 earlier closes at PF 1.10 or higher at each stage. The batch API accepts other minimums and stage depths.
- Consistency adapts CTS-A-O src/core/pipeline/base-windows.ts. Base requires both elapsed-time halves before entry to clear the floor with at least three closes each. Combined requires both gate types.
- Fixed and DCA are evaluated on separate tapes. DCA retains the original exit and adds at most two 2.5-unit legs, one per bar, after a confirmed adverse close and next open at least one or two thirds of the stop distance away, capped at 2%. No addition through the stop. Each leg pays costs. Stage scores use return per unit deployed. The book includes actual leg notionals.
- The Axis variant uses CTS-K-N's four-close recovery idea with a 1.20 PF threshold and last loss. It contributes 0.1 unit. This variant does not emulate a moving EMA ladder.
- Block 1 through 6 each count positive trailing sums from one through that count, adding 0.2 per level on the same set. Relate tracks five consecutive-loss steps, increasing by 0.2 per step only after two positive six-trial groups at that step. All sizing uses prior selected unit outcomes.
- The drawdown book keeps the same selected trades. Size is 1 / (1 + prior shadow drawdown / 0.005), with a 0.25 floor. The shadow book uses unscaled returns. Stacked multiplies Block 6, Relate and drawdown factors and adds Axis separately.

Compare total notional alongside PF and drawdown. Sizing can reduce losses by lowering exposure. DD is peak-to-trough within one scored book, in additive notional units. Never sum per-book drawdowns into a portfolio drawdown. A book contains overlapping alternatives across transfer records. Do not treat them as independent trades. Partial fills, funding and account limits require separate exchange verification. The modules do not submit orders or alter live settings.
