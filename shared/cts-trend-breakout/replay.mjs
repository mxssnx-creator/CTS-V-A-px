import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { signalProfiles, observeMinute, directionFor } from './signals.mjs'

import { batch as replayStages } from "./batch.mjs"
import { rangeProfiles, rangeDirection, addToBasket, adaptiveProfiles, controls, adaptiveDirection } from './adaptive.mjs'

const [, , directory, output, mode, suite] = process.argv
if (!directory || !output || !['archive', 'breadth', '48h', '72h'].includes(mode)) {
  throw new Error('Usage: node replay.mjs <candle-directory> <result.json> <archive|breadth|48h|72h> [adaptive|staged]')
}
const minute = 60_000, day = 1440 * minute
const staged = suite === 'staged'
if (suite && !staged && suite !== 'adaptive') throw Error('Unknown suite')
const profiles = staged ? [...adaptiveProfiles, ...rangeProfiles] : suite ? [...controls, ...adaptiveProfiles] : signalProfiles()
const ranges = [['Micro', .003, .003, 15], ['Minimal', .006, .004, 30],
  ['Short', .012, .009, 60], ['Low-Range', .004, .004, 24]]
const costs = [0.0011, 0.0016]
const windows = [[10, 6, 0], [10, 6, 1], [20, 9, 0], [20, 9, 2], [40, 12, 0], [40, 12, 3]]
const pf = (gain, loss) => loss ? gain / loss : gain > 0 ? Infinity : 0
const time = value => Date.parse(value + 'T00:00:00Z')
const archiveFolds = [
  ['2026-10-25', '2026-10-28', '2026-10-31'],
  ['2026-10-29', '2026-11-01', '2026-11-04'],
  ['2026-11-02', '2026-11-05', '2026-11-08']
].map(fold => fold.map(time))

function directionalTapes(bars, signals, target, stop, hold, start) {
  const output = [[], []]
  const next = [start + 1, start + 1]
  for (let i = start + 1; i < bars.length; i++) {
    const side = signals[i - 1]
    if (!side) continue
    const index = side > 0 ? 1 : 0
    if (i < next[index]) continue
    const entry = bars[i].open
    for (let j = i; j < Math.min(i + hold, bars.length); j++) {
      const row = bars[j]
      const stopped = side > 0 ? row.low <= entry * (1 - stop) : row.high >= entry * (1 + stop)
      const won = side > 0 ? row.high >= entry * (1 + target) : row.low <= entry * (1 - target)
      if (!stopped && !won && j < i + hold - 1) continue
      const gross = stopped ? -stop : won ? target : side * (row.close / entry - 1)
      output[index].push([i, j, gross])
      next[index] = j + 1
      break
    }
  }
  return output
}

function score(tape, fold, cost) {
  const [, from, end] = fold
  const gain = [0], loss = [0]
  let visible = 0
  const results = windows.map(() => ({ n: 0, gain: 0, loss: 0, dd: 0, activeHours: 0, positiveHours: 0 }))
  const equity = windows.map(() => ({ net: 0, peak: 0, hours: new Map() }))
  const pfBlock = (start, end, reverse) => {
    const g = gain[end] - gain[start], l = loss[end] - loss[start]
    return reverse ? pf(l, g) : pf(g, l)
  }
  for (const [entry, exit, gross] of tape) {
    if (exit >= end) break
    const net = gross - cost
    while (visible < tape.length && tape[visible][1] < entry) {
      const prevNet = tape[visible++][2] - cost
      gain.push(gain.at(-1) + Math.max(prevNet, 0))
      loss.push(loss.at(-1) + Math.max(-prevNet, 0))
    }
    if (entry < from) continue
    windows.forEach(([long, short, last], index) => {
      const beforeLast = visible - last, beforeShort = beforeLast - short, beforeLong = beforeShort - long
      if (beforeLong < 0 || pfBlock(beforeLong, beforeShort, false) < 1.25 ||
          pfBlock(beforeShort, beforeLast, false) < 1.15 ||
          (last && pfBlock(beforeLast, visible, true) < 1.15)) return
      const out = results[index], track = equity[index]
      out.n++
      out.gain += Math.max(net, 0)
      out.loss += Math.max(-net, 0)
      track.net += net
      track.peak = Math.max(track.peak, track.net)
      out.dd = Math.max(out.dd, track.peak - track.net)
      const hour = Math.floor(exit / 60)
      track.hours.set(hour, (track.hours.get(hour) ?? 0) + net)
    })
  }
  results.forEach((value, i) => {
    value.activeHours = equity[i].hours.size
    value.positiveHours = [...equity[i].hours.values()].filter(net => net > 0).length
  })
  return results
}

const entries = []
const files = readdirSync(directory).filter(name => name.endsWith('-USDT.json')).sort()
if (!files.length) throw Error('Expected at least one SYMBOL-USDT.json one-minute candle array')
// Build a small synchronized cross-section without keeping all OHLCV tapes in memory.
const peers = new Map()
if (suite) for (const file of files) {
  const state = {}
  for (const bar of JSON.parse(readFileSync(join(directory, file), 'utf8'))) {
    observeMinute(state, bar)
    addToBasket(peers, state)
  }
}
for (const file of files) {
  const symbol = file.slice(0, -5)
  const bars = JSON.parse(readFileSync(join(directory, file), 'utf8'))
  if (!Array.isArray(bars) || (mode === '48h' ? bars.length !== 2880 : mode === '72h' ? bars.length !== 4320 : bars.length < 5760) || bars.some((bar, i) =>
    ![bar.timestamp, bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite) ||
    bar.timestamp % minute || bar.low <= 0 || bar.volume < 0 ||
    bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close) ||
    (i > 0 && bar.timestamp !== bars[i - 1].timestamp + minute))) throw Error('Invalid 1-minute candle tape for ' + symbol)
  const o = bars[0].timestamp
  const folds = mode === '48h' ? [[0, 1440, 2880]] : mode === '72h' ? [[0, 2880, 4320]] : mode === 'archive' ? archiveFolds.map(fold => fold.map(t => (t - o) / minute))
    : [[0, bars.length - 2880, bars.length - 1440], [0, bars.length - 1440, bars.length]]
  if (folds.some(([start,,end]) => start < 0 || end > bars.length)) throw Error('Archive fold outside candle tape for ' + symbol)
  const state = {}
  const signals = profiles.map(() => new Int8Array(bars.length))
  bars.forEach((bar, i) => {
    observeMinute(state, bar)
    profiles.forEach((profile, p) => {
      // Trigger on the close of the primary timeframe. The next one-minute open fills.
      if ((bar.timestamp + minute) % (profile.timeframes[0] * minute) === 0) {
        signals[p][i] = profile.range ? rangeDirection(state, profile) : suite ? adaptiveDirection(state, profile, peers) : directionFor(state, profile)
      }
    })
  })
  const results = {}
  const diagnostics = {}
  for (const [profileIndex, tape] of signals.entries()) {
    for (const [name, target, stop, hold] of ranges) {
      if (profiles[profileIndex].range && profiles[profileIndex].range !== name) continue
      folds.forEach((fold, f) => {
        directionalTapes(bars, tape, target, stop, hold, fold[0]).forEach((sideTape, side) => {
          if (suite) {
            const [, from, end] = fold
            const closed = sideTape.filter(([entry, exit]) => entry >= from && exit < end)
            diagnostics[[profileIndex, name, side, f].join('|')] = {
              closed: closed.length,
              prehistory: sideTape.filter(([, exit]) => exit < from).length,
              rawNet: costs.map(cost => closed.reduce((sum, trade) => sum + trade[2] - cost, 0))
            }
          }
          costs.forEach((cost, c) => {
            if (staged) {
              const floor = { Micro: 1.05, Minimal: 1.08, Short: 1.12, 'Low-Range': 1.05 }[name]
              results[[profileIndex, name, side, c, f].join('|')] = replayStages(sideTape, fold, cost, floor)
              return
            }
            score(sideTape, fold, cost).forEach((item, w) => {
              if (item.n) (results[[profileIndex, name, side, c, w].join('|')] ??= {})[f] = item
            })
          })
        })
      })
    }
  }
  entries.push({ symbol, ...(suite ? { diagnostics, triggers: signals.map(tape => tape.reduce((n, d) => n + Math.abs(d), 0)) } : {}), folds: folds.map(fold => fold.map(i => new Date(o + i * minute).toISOString())), results })
  console.log(symbol, Object.keys(results).length)
}
writeFileSync(output, JSON.stringify({ profiles, ranges, costs, ...(staged ? { suite } : { windows }), entries },
  (_, value) => value === Infinity ? 'Infinity' : value))
