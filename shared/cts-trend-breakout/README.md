# Trend and breakout replay

The module calculates 648 independent trend and breakout profiles on complete UTC-aligned candles. The primary timeframe sets the direction. Multi-timeframe profiles require each selected higher timeframe to confirm that direction using its latest closed candle. Each profile owns its lookback and feature thresholds. The independent settings include drawdown recovery, path efficiency, relative return in the last quarter, price and volume activity, direction changes, true range expansion and a combined filter. Higher thresholds are separate variants.

Run the shared tests and an offline replay with Node 18 or newer.

```bash
node --test shared/cts-trend-breakout/signals.test.mjs
node shared/cts-trend-breakout/replay.mjs ./candles results.json breadth
```

Each `SYMBOL-USDT.json` contains contiguous, closed one-minute candles with open timestamp in epoch milliseconds and properties `open`, `high`, `low`, `close`, `volume`. Breadth mode uses two one-day holdouts at the end of at least four days of data. Archive mode reproduces the three dated three-day holdouts using the CTS-A-O minute archive. The replay scores fixed brackets separately by symbol, profile, range, side, Base policy, fold and cost scenario. Entries use the next minute open. Stop takes precedence when both barriers touch. Base reads strictly earlier closes from the same raw directional tape. Reported outcomes settle inside their holdout and use the explicit cost scenario.

`candidates.json` retains shortlisted parameters and forward results from the 50-symbol breadth check and the independent three-symbol archive. It specifies each bracket, time cap, directional Base windows and modeled costs. The portable replay estimates outcomes under its own bracket and fill rules. Engine adapters require separate native results before changing trading defaults.
