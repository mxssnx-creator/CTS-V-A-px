import { realpathSync } from "node:fs"
import { pathToFileURL } from 'node:url'
import { batch } from './batch.mjs'
import { writeTransfers } from './transfer.mjs'
import { dcaTrade, policies } from './coordination.mjs'

// A separate replay of StageBook for each policy, exact direction, cost and
// fixed/DCA tape. Prices used for settlement never enter the order decision.
export function admissions(tape, fold, cost, floor, settings, context) {
  const candidates = []
  const fills = tape.map(t => dcaTrade(t, cost, { ...context, dcaMode: settings?.dcaMode }))
  for (const [mode, series] of [['fixed', tape], ['dca', fills.map(x => x.trade)]]) {
    const qualified = batch(series, fold, cost, floor, { ...policies.edge, floorSteps: settings?.floorSteps, trace: true })
    for (const i of qualified.indices) {
      const [entry, exit, gross] = series[i]
      const fill = mode === 'dca' ? fills[i] : null
      candidates.push({ mode, entry, exit, net: gross - cost, legs: fill?.legs ?? 0,
        volume: fill?.notional ?? 1 })
    }
  }
  return { floor, candidates }
}

export function prepare(dir, output, settings = {}) {
  writeTransfers(dir, output,
    (t, fold, cost, floor, _, ctx) => admissions(t, fold, cost, floor, settings, ctx))
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  prepare(process.argv[2], process.argv[3], { dcaMode: process.argv[4] })
