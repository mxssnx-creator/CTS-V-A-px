# End checks and independent execution accounting

Run from the repository root with Node 18 or later. Each input file contains 4,320 contiguous completed minute candles for one symbol as described in ADAPTIVE.md. Keep the two cost scenarios separate.

```sh
cd shared/cts-trend-breakout
node --test *.test.mjs
node admissions.mjs /path/to/market eligible.json
node end-study.mjs /path/to/market eligible.json comparison.json
node rank.mjs comparison.json
node pipeline.mjs last25 reserve set < cycles.jsonl > decisions.jsonl
```

The first command after the tests captures the existing signed Base, Main, Real and final 12/24 admissions with independent lifetime Edge checks at each stage. The end study consumes this cache. Its optional last argument is the first scored minute index (default 2880). The additional checks see only the exact eligible set’s earlier closed shadow positions, including prior rejections. Changes of mode, side, policy, account or fee scenario require separate state. The original signed windows stay independent.

- Reference retains all Edge admissions. Seven alternatives use 8, 12, 16, 20, 24, 25 or 32 closes at the source floor. Both requires 12 and 24. Persistent requires 12 and both six-close halves. Stress subtracts another 5 bp from each of 12 closes. Robust removes the strongest gain from that stressed window and also requires a stressed 24. Auto chooses an eligible rule with positive prior cumulative return excluding its largest gain and a passing latest eight-trial PF. It abstains on insufficient evidence. Recovery is an independent exploratory rule. After 12 stressed shadow results above the higher of 1.20 or the configured floor it admits only eligible Last-12 trades. It pauses when its last four to eight admitted closes have PF at or below neutral, and requires a fresh stressed shadow window to rearm.
- Rank only a completed calibration period. Require at least 20 entry groups, 30% retention and positive finite PF above one after costs at both 11 and 16 bp. Rank by the weaker log PF adjusted for retention and drawdown. Then test the frozen rule on later data. Do not select by looking at later outcomes.
- Set, symbol, indication family, range and direction maintain separate histories for each direction and position mode. Each stage and gate counts signed qualification separately from eventual outcomes. Relation state uses the approved shadow population before the additional end check. Simultaneous closes are averaged within a relation. Axis 4/8/12 needs a recent loss and 1.20 PF. Block 1–6 adds 10% per positive suffix after an eight-close PF of 1.10. Relate requires two profitable six-trial groups at the exact pre-entry loss step. Reserve scales down on recent downside and cumulative drawdown, with a quarter-size floor. Blend combines the sizing methods. Auto compares realized shadow alternatives within each relation on up to 24 closes. These are experimental policies.
- Simultaneous entries in the same symbol and direction share one unit of intended exposure across qualifying records. Counts of entry groups, records, DCA additions and half exits are separate. DCA reserves six units of capacity for the original unit plus two 2.5-unit additions. Reported net and DD are additive returns under this budget. PF pools component gains and losses after allocation. DD uses settled cash flows grouped by final close minute, excluding open equity and intrabar drawdown. The fixed half-exit scenario realizes half at the next open after a favorable close covers the round-trip cost. Its P&L is reported on final close and is not fed back into admission.
- A high qualification PF cannot bound the next outcome. These comparisons do not account for funding, exchange minimums, margin competition, or liquidation. No policy is enabled on an account by this module.

## Streaming integration

Use one ExecutionPipeline per account, fee model and sizing policy. It drives the incremental StageBook with the same Edge defaults (12 closes, 1.10 PF) as the grouped replay. For already validated signals, ExecutionMirror can be called directly. The JSON-lines processor accepts one complete cycle per strictly increasing integer time. Example first cycle follows.

```json
{"time":1,"opens":[{"source":1,"meta":{"set":"config-7","symbol":"SOL-USDT","side":"long","family":"rsi","range":"Short","mode":"fixed"},"floor":1.12,"volume":1}],"closes":[{"source":1,"net":0.002}]}
```

Use strictly increasing source IDs. Each set ID must encode configuration, bracket and coordination. Supply every modeled position and eventual net fractional return, including unfilled or rejected positions. New entries are decided before that cycle's closes. Submit actual fills only against emitted intents in the fills array using source, fillId, qty, price, fee and reduce. Fees are in quote currency. Confirm unfilled cancellations with source IDs in cancellations. Pass metadata objects in report to request per-set stages and account totals. Rebuild ephemeral state by replaying the complete ordered event stream after restart. Discard historical intents during recovery.

An intent is a per-set sizing decision. The caller owns simultaneous-order aggregation, allocation of fills to source IDs, persistence, exchange limits and routing. The offline benchmark makes the equal allocation described above. No exchange client is invoked. Actual live PF stays unavailable until confirmed fills flatten positions. Partial fills and additional entries change quantity and cost basis without manufacturing extra closes.
