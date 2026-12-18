import { readFileSync, readdirSync, openSync, closeSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { signalProfile, observeMinute, directionFor } from './signals.mjs'
import { advanceSignal, newSignalState } from './cts-c-signals.mjs'
import { batch as replayStages } from './batch.mjs'

export const transfers = JSON.parse(readFileSync(new URL('./transfers.json', import.meta.url)))
const sideOf = value => value === 'long' ? 1 : value === 'short' ? -1 : 0
function excursion(rows, multiple) {
  const mean = rows.reduce((a, b) => a + b.close, 0) / rows.length
  const sd = Math.sqrt(rows.reduce((a, b) => a + (b.close - mean) ** 2, 0) / rows.length)
  const d = rows.at(-1).close - mean
  return sd && Math.abs(d) > multiple * sd ? -Math.sign(d) : 0
}

function inverseSar(s, bars, i) {
  if (!i) return 0
  const b = bars[i], prev = bars[i - 1], older = bars[i - 2] ?? prev
  if (i === 1) {
    s.up = b.high >= prev.high
    s.extreme = s.up ? b.high : b.low
    s.line = s.up ? prev.low : prev.high
    s.step = .02
  }
  s.line += s.step * (s.extreme - s.line)
  s.line = s.up ? Math.min(s.line, prev.low, older.low) : Math.max(s.line, prev.high, older.high)
  if (s.up ? b.low < s.line : b.high > s.line) {
    s.up = !s.up
    s.line = s.extreme
    s.extreme = s.up ? b.high : b.low
    s.step = .02
  } else if (s.up ? b.high > s.extreme : b.low < s.extreme) {
    s.extreme = s.up ? b.high : b.low
    s.step = Math.min(.2, s.step + .02)
  }
  return s.up ? -1 : 1
}

export function tapeFor(bars, config) {
  const state = newSignalState(), { type, period } = config
  const shared = signalProfile(type)
  return bars.map((b, i) => {
    if (shared) {
      observeMinute(state, b)
      return directionFor(state, shared)
    }
    const p = bars[i - 1]?.close, c = b.close
    if (type === 'inverse-known-sar-std') return inverseSar(state, bars, i)
    if (type === 'rsi') {
      if (!i) return 0
      const factor = i <= 14 ? 1 : 13 / 14
      state.avgGain = state.avgGain * factor + Math.max(c - p, 0)
      state.avgLoss = state.avgLoss * factor + Math.max(p - c, 0)
      if (i < 14) return 0
      const prev = state.previousRsi ?? 50
      const r = state.previousRsi = state.avgLoss ? 100 - 100 / (1 + state.avgGain / state.avgLoss) : 100
      return prev < 35 && r >= 35 ? 1 : prev > 65 && r <= 65 ? -1 : 0
    }
    if (type === 'bollinger') return i < 19 ? 0 : excursion(bars.slice(i - 19, i + 1), 2)
    if (type === 'mc-bbx-25') {
      const turn = i >= 20 ? excursion(bars.slice(i - 20, i), 2.5) : 0
      return turn * (c - p) > 0 ? turn : 0
    }
    if (type.startsWith('low-range-') || type === 'inverse-failed-break-20') {
      const n = type === 'inverse-failed-break-20' ? 20 : Number(type.split('-')[2])
      if (i < n) return 0
      const prior = bars.slice(i - n, i)
      const high = Math.max(...prior.map(x => x.high)), low = Math.min(...prior.map(x => x.low))
      if (n === 20) return b.high > high && c < high && c < b.open ? -1 :
        b.low < low && c > low && c > b.open ? 1 : 0
      const width = high - low
      if (!width || width > p * .025) return 0
      if (n === 6) return p <= low + width / 4 && c > p ? 1 : p >= high - width / 4 && c < p ? -1 : 0
      if (i < 24) return 0
      const full = bars.slice(i - 24, i)
      if (width > .65 * (Math.max(...full.map(x => x.high)) - Math.min(...full.map(x => x.low)))) return 0
      return c > high ? 1 : c < low ? -1 : 0
    }
    if (!period) throw Error('Unsupported transfer ' + type)
    return sideOf(advanceSignal(state, c, type, period, b))
  })
}

export function* iterateTransfers(bars, symbol, evaluate = replayStages, configs = transfers) {
  if (bars.length < 4320 || bars.some((b, i) => b.timestamp % 60000 ||
    (i && b.timestamp !== bars[i - 1].timestamp + 60000) ||
    ![b.timestamp, b.open, b.high, b.low, b.close, b.volume].every(Number.isFinite) ||
    b.volume < 0 || b.low <= 0 || b.high < Math.max(b.open, b.close) || b.low > Math.min(b.open, b.close)))
    throw Error('Expected at least 72 hours of contiguous closed minutes')
  const cache = new Map()
  let average = 0
  const atr = bars.map((b, i) => {
    const p = bars[i - 1]?.close ?? b.close
    const tr = Math.max(b.high - b.low, Math.abs(b.high - p), Math.abs(b.low - p))
    return average = i ? (13 * average + tr) / 14 : tr
  })
  for (const [id, cfg] of configs.entries()) {
    if (cfg.symbol && cfg.symbol !== symbol) continue
    const key = cfg.type + '/' + cfg.period
    if (!cache.has(key)) cache.set(key, tapeFor(bars, cfg))
    const signals = cache.get(key), side = sideOf(cfg.side)
    for (const cost of [.0011, .0016]) {
      const tape = []
      for (let i = 1; i < bars.length; i++) {
        if (signals[i - 1] !== side) continue
        const entry = bars[i].open
        const tp = cfg.tp ?? Math.max(cfg.atr * Math.max(atr[i - 1] / entry, .0004), 1.5 * cost)
        const sl = cfg.sl ?? tp * cfg.ratio
        for (let j = i; j < Math.min(bars.length, i + cfg.hold); j++) {
          const b = bars[j]
          const stop = side > 0 ? b.low <= entry * (1 - sl) : b.high >= entry * (1 + sl)
          const win = side > 0 ? b.high >= entry * (1 + tp) : b.low <= entry * (1 - tp)
          if (!stop && !win && j < i + cfg.hold - 1) {
            if (j === bars.length - 1) i = bars.length
            continue
          }
          tape.push([i, j, stop ? -sl : win ? tp : side * (b.close / entry - 1)])
          i = j
          break
        }
      }
      const floor = { Micro: 1.05, Minimal: 1.08, Short: 1.12, short: 1.12, wide: 1.25, 'Low-Range': 1.05 }[cfg.range]
      yield { id, symbol, cost, ...evaluate(tape, [0, 2880, bars.length], cost, floor, undefined, { config: cfg, bars, atr }) }
    }
  }
}

export function runTransfers(...args) {
  return Array.from(iterateTransfers(...args))
}

// Keep only the current market and output row in memory. Publish only a
// complete array so a failed run cannot replace a valid earlier result.
export function writeTransfers(dir, output, evaluate = replayStages) {
  const files = readdirSync(dir).filter(x => x.endsWith('-USDT.json')).sort()
  if (!files.length) throw Error('No symbols')
  const temp = output + '.' + process.pid + '.tmp'
  const fd = openSync(temp, 'wx')
  try {
    try {
      writeFileSync(fd, '[')
      let first = true
      for (const file of files) {
        const bars = JSON.parse(readFileSync(join(dir, file)))
        for (const row of iterateTransfers(bars, file.slice(0, -5), evaluate)) {
          writeFileSync(fd, (first ? '' : ',') + JSON.stringify(row, (_, v) => v === Infinity ? 'Infinity' : v))
          first = false
        }
      }
      writeFileSync(fd, ']')
    } finally { closeSync(fd) }
    renameSync(temp, output)
  } catch (error) {
    unlinkSync(temp)
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  writeTransfers(process.argv[2], process.argv[3])
