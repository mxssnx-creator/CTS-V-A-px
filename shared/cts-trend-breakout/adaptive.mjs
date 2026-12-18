import { directionFor } from './signals.mjs'

// Two parameter sets per family. Reuse the rolling features already computed by observeMinute.
export const adaptiveProfiles = ['acceleration', 'relative', 'expansion', 'reclaim', 'adaptive'].flatMap(family =>
  [[10, [1, 5, 15]], [20, [1, 5, 15, 30]]].map(([period, timeframes]) => ({
    family, period, timeframes, id: ['adaptive-v1', family, period, timeframes.join('+')].join('/')
  })))

export const controls = [10, 20].flatMap(period => ['trend', 'breakout'].map(family =>
  ({ family, period, feature: 'plain', timeframes: period === 10 ? [1, 5, 15] : [1, 5, 15, 30],
    id: [family, period, period === 10 ? '1+5+15' : '1+5+15+30', 'plain'].join('/') })))

function reclaim(history, period) {
  const bar = history.at(-1)
  let high = -Infinity, low = Infinity
  for (let i = history.length - period - 1; i < history.length - 1; i++) {
    high = Math.max(high, history[i].high)
    low = Math.min(low, history[i].low)
  }
  if (bar.close <= low || bar.close >= high || (bar.low < low && bar.high > high)) return 0
  const mid = (bar.high + bar.low) / 2
  if (bar.low < low && bar.close > Math.max(mid, bar.open)) return 1
  if (bar.high > high && bar.close < Math.min(mid, bar.open)) return -1
  return 0
}

// Each symbol contributes once per minute. Include the current symbol, removed at evaluation.
export function addToBasket(basket, state) {
  const frame = state.frames?.[1]
  if (!frame || frame.asOf !== state.lastTimestamp + 60000) return
  const row = basket.get(state.lastTimestamp) ?? { 10: [0, 0], 20: [0, 0] }
  for (const period of [10, 20]) {
    const value = frame.metrics[period]?.recent
    if (!Number.isFinite(value)) continue
    row[period][0] += value
    row[period][1]++
  }
  basket.set(state.lastTimestamp, row)
}

export function adaptiveDirection(state, profile, basket) {
  if (!profile.id.startsWith('adaptive-v1/')) return directionFor(state, profile)
  const { family, period, timeframes: [base, fast, slow] } = profile
  const primary = state.frames?.[base]
  const m = primary?.metrics?.[period]
  if (!m || primary.asOf !== state.lastTimestamp + 60000) return 0
  const confirmation = frame => {
    const f = state.frames[frame]
    return f?.asOf === Math.floor(primary.asOf / (frame * 60000)) * frame * 60000
      ? f.metrics?.[period]?.trend : undefined
  }
  const short = confirmation(fast), long = confirmation(slow)
  if (profile.timeframes.length === 4 && confirmation(profile.timeframes[3]) !== long) return 0
  if (!short || !long) return 0
  const side = m.trend
  const aligned = side && side === short && side === long
  const accelerating = side * m.recent > Math.abs(m.preceding) && side * m.recent > 0
  const active = m.volume >= 1.15 && m.expansion >= 1.2
  const regime = family === 'adaptive'
    ? m.efficiency < .25 ? 'reclaim' : active ? 'expansion' : 'acceleration'
    : family
  if (regime === 'reclaim') {
    const turn = reclaim(primary.history, period)
    return turn && turn === long && turn * m.preceding < 0 && m.volume >= 1 ? turn : 0
  }
  if (!aligned) return 0
  if (regime === 'expansion') return active && m.breakout === side && m.activity >= .4 ? side : 0
  if (regime === 'acceleration') return accelerating && m.efficiency >= .3 ? side : 0
  if (regime !== 'relative' || side * m.recent <= 0) return 0
  const [total, count] = basket?.get(state.lastTimestamp)?.[period] ?? [0, 0]
  if (count < 2) return 0
  const peerMean = (total - m.recent) / (count - 1)
  return side * peerMean > 0 && side * m.recent > 1.2 * side * peerMean ? side : 0
}

// Separate range-specific entry policies. Never share an outcome across brackets.
export const rangeProfiles = ['Micro', 'Minimal', 'Short'].flatMap((range, i) =>
  [10, 20].map(period => ({
    id: 'range-v1/' + range + '/' + period, family: range, range, period,
    timeframes: [[1, 5], [1, 5, 15], [1, 15, 30]][i]
  })))

export function rangeDirection(state, profile) {
  const { period, range, timeframes } = profile
  const frame = state.frames?.[1]
  const m = frame?.metrics?.[period]
  if (!m || frame.asOf !== state.lastTimestamp + 60000) return 0
  const side = m.trend
  if (!side || side * m.recent <= 0) return 0
  for (const n of timeframes.slice(1)) {
    const f = state.frames[n], width = n * 60000
    if (f?.asOf !== Math.floor(frame.asOf / width) * width || f.metrics?.[period]?.trend !== side) return 0
  }
  if (range === 'Micro') return m.activity >= .35 && m.volume >= 1 && m.expansion >= 1 ? side : 0
  if (range === 'Minimal') return side * m.preceding < 0 && m.efficiency >= .2 ? side : 0
  if (range === 'Short') return m.breakout === side && m.volume >= 1.15 && m.expansion >= 1.2 ? side : 0
  return 0
}
