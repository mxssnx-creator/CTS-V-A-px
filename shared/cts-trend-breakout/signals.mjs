export const TIMEFRAMES = [1, 5, 15, 30]
export const PERIODS = [10, 20, 40]
export const FEATURES = ['plain', 'drawdown-recovery', 'efficiency', 'recent-return',
  'recent-activity', 'direction-change', 'true-range-expansion', 'combined',
  'drawdown-recovery-strict', 'efficiency-strict', 'recent-return-strict', 'recent-activity-strict']

export const FRAME_SETS = [[1], [5], [15], [30], [1, 5], [1, 15], [5, 15], [1, 5, 15], [5, 15, 30]]

export function signalProfiles() {
  return ['trend', 'breakout'].flatMap(family => PERIODS.flatMap(period =>
    FRAME_SETS.flatMap(timeframes => FEATURES.map(feature => ({
      family, period, timeframes, feature, id: [family, period, timeframes.join('+'), feature].join('/')
    })))))
}

const profileIndex = new Map(signalProfiles().map(profile => [profile.id, profile]))
export const signalProfile = id => profileIndex.get(id)

function interval(state, frame, bar) {
  const size = frame * 60_000
  const start = Math.floor(bar.timestamp / size) * size
  if (state.bucket?.timestamp !== start) {
    state.bucket = { ...bar, timestamp: start }
    state.count = bar.timestamp === start ? 1 : 0
  } else if (state.count > 0) {
    state.bucket.high = Math.max(state.bucket.high, bar.high)
    state.bucket.low = Math.min(state.bucket.low, bar.low)
    state.bucket.close = bar.close
    state.bucket.volume += bar.volume
    state.count++
  }
  if (bar.timestamp + 60_000 !== start + size) return
  if (state.count !== frame) {
    state.history = []
    state.metrics = {}
    return
  }
  state.history.push(state.bucket)
  if (state.history.length > 42) state.history.shift()
  state.metrics = Object.fromEntries(PERIODS.map(period => [period, features(state.history, period)]))
  state.asOf = start + size
}

function features(bars, period) {
  if (bars.length < period + 2) return
  const bar = bars.at(-1), previous = bars.at(-2)
  const prior = bars.slice(-period - 1, -1)
  const oldest = prior[0].close
  const width = Math.max(2, Math.floor(period / 4))
  const segment = bars.slice(-width - 1)
  const recent = bar.close / segment[0].close - 1
  const preceding = segment[0].close / bars.at(-2 * width - 1).close - 1
  let upper = -Infinity, lower = Infinity, distance = 0, tr = 0, volume = 0
  let high = prior[0].close, low = high, down = 0, up = 0
  let last = bars.at(-period - 2).close
  for (const row of prior) {
    upper = Math.max(upper, row.high)
    lower = Math.min(lower, row.low)
    if (row !== prior[0]) distance += Math.abs(row.close - last)
    tr += Math.max(row.high - row.low, Math.abs(row.high - last), Math.abs(row.low - last))
    volume += row.volume
    high = Math.max(high, row.close)
    low = Math.min(low, row.close)
    down = Math.max(down, 1 - row.close / high)
    up = Math.max(up, row.close / low - 1)
    last = row.close
  }
  const average = tr / period
  const range = Math.max(bar.high - bar.low, Math.abs(bar.high - previous.close), Math.abs(bar.low - previous.close))
  distance += Math.abs(bar.close - previous.close)
  const trend = Math.sign(bar.close - oldest)
  const breakout = bar.close > upper ? 1 : bar.close < lower ? -1 : 0
  let active = 0
  for (let i = 1; i < segment.length; i++) active += Math.abs(segment[i].close - segment[i - 1].close)
  return {
    trend, breakout, down, up, recent, preceding,
    downRecovery: down ? (high - segment[0].close - Math.max(0, high - bar.close)) / (high * down) : 0,
    upRecovery: up ? (segment[0].close - low - Math.max(0, bar.close - low)) / (low * up) : 0,
    efficiency: distance ? Math.abs(bar.close - oldest) / distance : 0,
    activity: average > 0 ? active / (width * average) : 0,
    volume: volume > 0 ? bar.volume / (volume / period) : 0,
    expansion: average > 0 ? range / average : 0
  }
}

export function observeMinute(state, bar) {
  if (bar.timestamp === state.lastTimestamp) return
  if (state.lastTimestamp !== undefined && bar.timestamp !== state.lastTimestamp + 60_000) state.frames = {}
  state.lastTimestamp = bar.timestamp
  const frames = state.frames ??= {}
  for (const frame of TIMEFRAMES) interval(frames[frame] ??= { history: [] }, frame, bar)
}

export function directionFor(state, profile) {
  const [base, ...confirmations] = profile.timeframes
  const primary = state.frames?.[base]
  if (primary?.asOf !== state.lastTimestamp + 60_000) return 0
  const signal = primary.metrics?.[profile.period]
  const side = signal?.[profile.family] ?? 0
  if (!side || confirmations.some(frame => state.frames?.[frame]?.metrics?.[profile.period]?.trend !== side)) return 0
  const recovery = side > 0 ? signal.downRecovery : signal.upRecovery
  const recentRatio = side * signal.recent / Math.max(0.00001, Math.abs(signal.preceding))
  switch (profile.feature) {
    case 'plain': return side
    case 'drawdown-recovery': return recovery >= 0.25 ? side : 0
    case 'efficiency': return signal.efficiency >= 0.30 ? side : 0
    case 'recent-return': return recentRatio >= 0.8 ? side : 0
    case 'recent-activity': return signal.activity >= 0.65 && signal.volume >= 1.15 ? side : 0
    case 'direction-change': return side * signal.preceding < 0 && side * signal.recent > 0 ? side : 0
    case 'true-range-expansion': return signal.expansion >= 1.4 ? side : 0
    case 'drawdown-recovery-strict': return recovery >= 0.5 ? side : 0
    case 'efficiency-strict': return signal.efficiency >= 0.5 ? side : 0
    case 'recent-return-strict': return recentRatio >= 1.4 ? side : 0
    case 'recent-activity-strict': return signal.activity >= 0.9 && signal.volume >= 1.5 ? side : 0
    case 'combined': return signal.efficiency >= 0.30 && recentRatio >= 0.8 && signal.volume >= 1.15 ? side : 0
    default: throw new Error('Unknown trend or breakout feature')
  }
}

const sourcePrefix = 'trend-breakout-v1/'
export const TREND_BREAKOUT_SOURCES = signalProfiles().map(profile => ({
  id: sourcePrefix + profile.id, label: profile.id, kind: 'tactic'
}))
export const trendBreakoutProfile = id => id.startsWith(sourcePrefix) ? signalProfile(id.slice(sourcePrefix.length)) : undefined
