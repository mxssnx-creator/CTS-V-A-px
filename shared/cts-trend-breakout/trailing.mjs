// Gross excursion thresholds in fractions of entry. Stop changes take effect
// on the next bar only. The two early-defense variants can exit at a net loss.
export const trails = Object.freeze([
  ['tight', .00025, .0005, .25],
  ['short', .0005, .001, .35],
  ['medium', .001, .0015, .4],
  ['wide', .002, .0025, .5],
  ['runner', .004, .0035, .6],
  ['scratch', 0, .0006, .5, .9, 0],
  ['protect', 0, .001, .6, .6, -.5]
].map(([name, arm, gap, giveback, threshold = 1, lock = 1]) => Object.freeze({name, arm, gap, giveback, threshold, lock})))

export class TrailingStop {
  #sign
  #entry
  #cost
  #config
  #stop = null
  #last = null
  #exit = null
  constructor(side, entry, cost, name) {
    this.#config = trails.find(p => p.name === name)
    if (!this.#config || !['long','short'].includes(side) ||
        !(Number.isFinite(entry) && entry > 0 && Number.isFinite(cost) && cost >= 0))
      throw Error('Invalid trailing settings')
    this.#sign = side === 'long' ? 1 : -1
    this.#entry = entry
    this.#cost = cost
  }
  get stop() { return this.#stop }
  advance({timestamp,open,high,low,close}) {
    if (this.#exit !== null) return this.#exit
    if (![timestamp,open,high,low,close].every(Number.isFinite) || low <= 0 ||
      low > Math.min(open,close) || high < Math.max(open,close) ||
      (this.#last !== null && timestamp !== this.#last + 60000)) throw Error('Invalid trailing candle')
    this.#last = timestamp
    const sign = this.#sign
    if (this.#stop !== null && (sign > 0 ? low <= this.#stop : high >= this.#stop)) {
      this.#exit = sign > 0 ? Math.min(open,this.#stop) : Math.max(open,this.#stop)
      return this.#exit
    }
    const profit = sign * (close / this.#entry - 1)
    const {arm,gap,giveback,threshold,lock} = this.#config
    if (profit >= this.#cost * threshold + arm) {
      const locked = Math.max(this.#cost * lock, profit - Math.max(gap, profit * giveback))
      const next = this.#entry * (1 + sign * locked)
      if (this.#stop === null || sign * (next - this.#stop) > 0) this.#stop = next
    }
    return null
  }
}

export function trailTrade(bars, trade, side, cost, name) {
  const [entry, exit] = trade
  const price = bars[entry].open
  const stop = new TrailingStop(side,price,cost,name)
  for (let i = entry; i <= exit; i++) {
    const fill = stop.advance(bars[i])
    if (fill !== null) return [entry,i,(side === 'long' ? 1 : -1) * (fill / price - 1)]
  }
  return trade
}

// One selector per source set. Compare matched shadow exits only once the
// original position has settled. No candidate can see its own outcome.
export class TrailSelector {
  #history = []
  choose() {
    const n = this.#history.length
    if (n < 12) return 'off'
    let best = 'off', score = 0
    for (const {name} of trails) {
      let changed = 0, delta = 0, first = 0, g = 0, l = 0, equity = 0, peak = 0, dd = 0
      for (let i = 0; i < n; i++) {
        const row = this.#history[i], v = row[name]
        if (v !== row.off) changed++
        delta += v - row.off
        if (v > 0) g += v
        else l -= v
        equity += v
        peak = Math.max(peak,equity)
        dd = Math.max(dd,peak-equity)
        if (i === Math.floor(n / 2) - 1) { first = delta; delta = 0 }
      }
      if (first < 0 || delta < 0 || changed < 2) continue
      const merit = Math.min(first,delta) + .25 * (first + delta) - .1 * dd
      if (g > l && merit > score) { best = name; score = merit }
    }
    return best
  }
  settle(results) {
    if (![results.off,...trails.map(p=>results[p.name])].every(Number.isFinite))
      throw Error('Missing trailing outcome')
    this.#history.push({...results})
    if (this.#history.length > 36) this.#history.shift()
  }
}

// Maintain parallel shadow exits independently from the venue. Only the
// selected profile emits an instruction. Continue the other trials until
// the source's original close to keep comparison windows matched.
export class TrailBook {
  #entry
  #cost
  #sign
  #selected
  #stops
  #returns = {}
  #last = null
  constructor(side, entry, cost, selected) {
    if (selected !== 'off' && !trails.some(t=>t.name===selected)) throw Error('Unknown trail')
    this.#selected = selected
    this.#entry = entry
    this.#cost = cost
    this.#sign = side === 'long' ? 1 : -1
    this.#stops = new Map(trails.map(({name}) => [name,new TrailingStop(side,entry,cost,name)]))
  }
  advance(bar) {
    if (this.#last !== null && bar.timestamp !== this.#last + 60000) throw Error('Out-of-order trail')
    let update = null
    for (const [name, stop] of this.#stops) {
      if (Object.hasOwn(this.#returns,name)) continue
      const previous = stop.stop
      const fill = stop.advance(bar)
      if (fill !== null) this.#returns[name] = this.#sign * (fill / this.#entry - 1) - this.#cost
      if (name === this.#selected && (fill !== null || previous !== stop.stop))
        update = { name, stop: stop.stop, triggered: fill !== null, modeledFill: fill }
    }
    this.#last = bar.timestamp
    return update
  }
  results(original) {
    if (this.#last === null) throw Error('Missing trailing candles')
    return Object.fromEntries(trails.map(({name})=>[name,this.#returns[name] ?? original]))
  }
}
