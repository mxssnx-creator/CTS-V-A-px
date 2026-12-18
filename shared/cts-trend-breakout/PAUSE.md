# Signed Pause lanes

The shared StageBook, ExecutionPipeline and batch replay include Pause alongside Last by default. Base adds 240 lanes (630 total). Main and Real each add 144 lanes per admitted parent (378 total). Final still uses only 12 and 24. Original path IDs stay stable. An example new ID is `Pause/10/-4/-2`.

For each Long and Short combination, +N skips the next entry whenever the latest N parent settlements are all profitable. −N skips after N consecutive losses. N runs from 1 through 4. A flat settlement breaks either streak. The veto is recomputed at entry from prior closes only. No timer or cooldown counter runs. A paused child retains its own history and any pending orders. Its parent continues settling so the veto can clear.

Reserve the newest N observations for Pause. Evaluate Short and then Long on disjoint older closes with the original signed PF thresholds. Require the complete window. The veto itself supplies no gain or loss to validation PF. A 0/0 Pause child simply forwards a qualified parent when the veto clears. Settlements always use the actual signed net result. Multiple qualifying paths still authorize only one source order.

For historical comparisons use `batch(tape, fold, cost, floor, { pause: false })` or `new StageBook(floors, edge, { pause: false })`. Regenerate admissions before comparing a cached end study with Pause. Existing published studies predate Pause. Shared modules do not submit exchange orders.
