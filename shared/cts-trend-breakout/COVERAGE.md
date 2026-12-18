# Processing and execution checks

The shared transfer, coordination and admission CLIs stream all matching profiles, markets and both fee scenarios. Each market needs at least 4,320 contiguous completed minutes. All minutes after the 2,880-minute warmup contribute to the scoring window. No top-K selection is applied. Output is published on successful completion only. Use iterateTransfers for additional configurations of supported signal types. The downstream end study expects the standard transfers.json IDs.

Optional floorSteps such as [0, 0.02, 0.04, 0.06] add to the source PF floor at Base, Main, Real and Final in batch and ExecutionPipeline. Every window uses the threshold for its stage. These are selection rules. Later settlements can lose money.

To retain one intent for every final validation, use check reference and settled reference. Choose sizing unit for original size, or axisReserve, blockReserve1 through blockReserve6, dcaReserve or balanced for positive fractions of the original allocation. Each relation scope reads only earlier closes. Reserve methods can reduce drawdown through smaller positions. Their profitability varied across test periods, so they are optional. The existing auto selector does not silently opt into the new policies.

Reconcile report.flow.validated with rejected plus intents, and intents with cancelled plus confirmed plus outstanding. Confirmed means a fully flattened venue order. Shadow and modeled closes never create a venue fill. A venue adapter still owns routing, limits, retries and fills. No exchange protection settings change.

For a separate DCA replay use the optional third CLI argument rebound on admissions.mjs. It waits for a completed recovery and a confirming open inside the adverse band. It uses up to two half-size additions. For comparable exposure, end-study keeps the original six-unit budget denominator for both DCA variants. Always rebuild admissions when changing the grid, floor steps or DCA policy.
