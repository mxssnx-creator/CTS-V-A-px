// Feed net unit outcomes only after settlement. One instance per set, venue,
// mode and fee scenario. The shadow stream includes later rejected candidates.
const ratio = (g, l) => l ? g / l : g ? Infinity : null
export const methods = Object.freeze(['reference', 'recent', 'persistent', 'trimmed', 'confidence',
  'adaptive', 'drawdown', 'trend', 'reversal', 'quiet', 'active', 'aligned', 'defensive'])
function metrics(a, n) {
  let gain = 0, loss = 0, best = 0, worst = 0, sum2 = 0
  for (let i = Math.max(0, a.length - n); i < a.length; i++) {
    const x = a[i]
    if (x > 0) gain += x
    else loss -= x
    best = Math.max(best, x)
    worst = Math.max(worst, -x)
    sum2 += x * x
  }
  const count = Math.min(a.length, n)
  const net = gain - loss
  return { gain, loss, count, best, worst, net, pf: ratio(gain, loss),
    confidence: sum2 ? net / Math.sqrt(sum2) : 0 }
}

// Only bars strictly before entry are accessible. Context is optional for
// native callers. A missing or incomplete frame disables price-dependent rules.
export function priorContext(bars, entry, side) {
  if (!bars || entry < 31 || !Number.isInteger(entry) || ![1, -1].includes(side)) return null
  let movement = 0, recent = 0
  for (let i = entry - 30; i < entry; i++) {
    const b = bars[i], p = bars[i - 1]
    if (!p || !b || b.timestamp - p.timestamp !== 60000 ||
        !(Number.isFinite(b.close) && b.close > 0 && Number.isFinite(p.close) && p.close > 0)) return null
    const change = Math.abs(b.close / p.close - 1)
    movement += change
    if (i >= entry - 5) recent += change
  }
  const last = bars[entry - 1].close
  return { slope: side * (last / bars[entry - 16].close - 1),
    impulse: side * (last / bars[entry - 2].close - 1),
    pace: movement > 0 ? recent * 6 / movement : 0 }
}

export class SettledPolicy {
  #history = []
  #floor
  #trials = new Map()
  #issued = new WeakSet()
  constructor(floor = 1.05) {
    if (!Number.isFinite(floor) || floor < 1) throw Error('Invalid floor')
    this.#floor = floor
  }
  decide(context = null) {
    const a = this.#history
    const fast = metrics(a, 6), slow = metrics(a, 24)
    const good = s => s.pf > 1 && s.pf >= this.#floor
    const recent = fast.count === 6 && good(fast)
    const stable = slow.count >= 12 && good(slow)
    const persistent = recent && stable
    const trimmed = stable && slow.gain - slow.best > this.#floor * slow.loss
    const confidence = stable && slow.confidence >= 1
    const trend = stable && context?.slope > 0
    const reversal = stable && context?.slope < 0 && context?.impulse > 0
    const quiet = stable && context?.pace <= 1
    const active = stable && context?.pace > 1
    const aligned = persistent && context?.impulse > 0
    const defensive = trimmed && fast.net > 0 && context?.pace < 1.5
    // Compare settled alternatives using earlier trial gains only. The reference
    // is a candidate, while adaptive never trains on its own decisions.
    const out = { reference: 1, recent: +recent, persistent: +persistent, trimmed: +trimmed,
      confidence: +confidence, trend: +trend, reversal: +reversal, quiet: +quiet,
      active: +active, aligned: +aligned, defensive: +defensive,
      drawdown: stable ? Math.min(1, .003 / Math.max(.003, slow.worst)) * (recent ? 1 : .35) : .15 }
    let score = 0, adaptive = 0
    for (const [k, history] of this.#trials) {
      if (!out[k] || history.length < 8) continue
      const s = metrics(history, 24)
      const excess = s.net - s.best
      if (good(s) && excess > score) { score = excess; adaptive = out[k] }
    }
    out.adaptive = adaptive
    this.#issued.add(out)
    return Object.freeze(out)
  }
  settle(decision, net) {
    if (!Number.isFinite(net)) throw Error('Unknown outcome')
    if (!this.#issued.delete(decision)) return false
    this.#history.push(net)
    if (this.#history.length > 24) this.#history.shift()
    for (const [k, v] of Object.entries(decision)) {
      if (!v || k === 'adaptive') continue
      if (!this.#trials.has(k)) this.#trials.set(k, [])
      const a = this.#trials.get(k)
      a.push(net * v)
      if (a.length > 24) a.shift()
    }
    return true
  }
}
