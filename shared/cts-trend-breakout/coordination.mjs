import { pathToFileURL } from 'node:url'
import { batch } from './batch.mjs'
import { writeTransfers } from './transfer.mjs'

const pf = (gain, loss) => loss ? gain / loss : gain ? Infinity : null
export const policies = {
  normal: {},
  edge: { edge: { minSamples: 12, minPf: 1.1 } },
  consistency: { split: true },
  combined: { split: true, edge: { minSamples: 12, minPf: 1.1 } }
}

// Keep the original fixed exit. Add only after a completed adverse close, at
// the following open inside the stop. Each leg contributes its own entry cost.
export function dcaTrade(trade, cost, { config, bars, atr, dcaMode = "standard" }) {
  if (!['standard', 'rebound'].includes(dcaMode)) throw Error('Unknown DCA mode')
  const [start, end, gross] = trade
  const side = config.side === 'long' ? 1 : -1
  const price = bars[start].open
  const tp = config.tp ?? Math.max(config.atr * Math.max(atr[start - 1] / price, .0004), 1.5 * cost)
  const sl = config.sl ?? tp * config.ratio
  const exit = price * (1 + side * gross)
  let legs = 0, notional = 1, total = gross
  for (let i = start + 1; i <= end && legs < 2; i++) {
    const distance = Math.min(.02, sl * (legs + 1) / 3)
    const entry = bars[i].open
    const adverse = side * (1 - entry / price)
    if (side * (1 - bars[i - 1].close / price) < distance || adverse < distance || adverse >= sl) continue
    // Only add on a completed recovery candle while the next open is
    // still inside the adverse band. Never enlarge the original stop.
    const rebound = dcaMode === 'rebound'
    if (rebound && (i < start + 2 ||
      !(side * (bars[i - 1].close - bars[i - 2].close) > 0) ||
      !(side * (entry - bars[i - 1].close) >= 0))) continue
    const size = rebound ? .5 : 2.5
    total += size * side * (exit / entry - 1)
    notional += size
    legs++
  }
  return { trade: [start, end, total / notional], notional, legs }
}

function summary() {
  return { closes: 0, legs: 0, volume: 0, gain: 0, loss: 0, net: 0, peak: 0, dd: 0 }
}
function record(row, net, size, legs) {
  row.closes++
  row.legs += legs
  row.volume += size
  row.gain += Math.max(net * size, 0)
  row.loss += Math.max(-net * size, 0)
  row.net += net * size
  row.peak = Math.max(row.peak, row.net)
  row.dd = Math.max(row.dd, row.peak - row.net)
}

// One invocation per exact config, market, direction, fold, cost and gate.
// Sizing reads only prior accepted unit closes. It cannot change qualification.
export function coordinate(tape, indices, from, cost, fills) {
  const rows = { normal: summary(), axis: summary(), relate: summary(), drawdown: summary(), stacked: summary() }
  for (let count = 1; count <= 6; count++) rows['block' + count] = summary()
  const history = [], trials = Array.from({ length: 6 }, () => [])
  let streak = 0, equity = 0, peak = 0
  for (const id of indices) {
    const [entry, , gross] = tape[id]
    const net = gross - cost
    const { notional = 1, legs = 0 } = fills?.[id] ?? {}
    const measured = entry >= from
    const add = (name, factor) => {
      if (measured) record(rows[name], net, notional * factor, legs)
    }
    const lastFour = history.slice(-4)
    const gain = lastFour.reduce((sum, v) => sum + Math.max(v, 0), 0)
    const loss = lastFour.reduce((sum, v) => sum + Math.max(-v, 0), 0)
    const axis = lastFour.length === 4 && lastFour.at(-1) < 0 && gain >= 1.2 * loss
    if (axis) add('axis', .1)
    let sum = 0, level = 0
    for (let count = 1; count <= 6; count++) {
      if (history.length >= count && (sum += history.at(-count)) > 0) level++
      add('block' + count, 1 + .2 * level)
    }
    // Require two profitable halves for this exact loss step before raising size.
    const bucket = trials[streak]
    const good = values => values.reduce((a, x) => a + x, 0) > 0
    const raised = streak && bucket.length >= 12 &&
      good(bucket.slice(-12, -6)) && good(bucket.slice(-6))
    const relate = raised ? 1 + .2 * streak : 1
    // Drawdown control retains every selected entry. Restore size as the
    // unscaled shadow book recovers so lower volume cannot lock in a pause.
    const risk = Math.max(.25, 1 / (1 + (peak - equity) / .005))
    add('normal', 1)
    add('relate', relate)
    add('drawdown', risk)
    add('stacked', (1 + .2 * level) * relate * risk + (axis ? .1 : 0))
    bucket.push(net)
    if (bucket.length > 12) bucket.shift()
    streak = net < 0 ? Math.min(5, streak + 1) : 0
    history.push(net)
    if (history.length > 6) history.shift()
    equity += net * notional
    peak = Math.max(peak, equity)
  }
  for (const row of Object.values(rows)) row.pf = pf(row.gain, row.loss)
  return rows
}

export function study(tape, fold, cost, floor, policy, context) {
  const results = {}
  const fills = tape.map(trade => dcaTrade(trade, cost, context))
  for (const [mode, series] of [['fixed', tape], ['dca', fills.map(x => x.trade)]]) {
    const same = mode === 'dca' && fills.every(x => !x.legs)
    for (const [name, settings] of Object.entries(policy ?? policies)) {
      const key = mode + '/' + name
      if (same) {
        results[key] = results['fixed/' + name]
        continue
      }
      const { indices, lanes } = batch(series, fold, cost, floor, { ...settings, trace: true })
      const books = coordinate(series, indices, fold[1], cost, mode === 'dca' ? fills : undefined)
      results[key] = { lanes, books }
    }
  }
  return { results }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , dir, output] = process.argv
  writeTransfers(dir, output, study)
}
