import { SettledPolicy, methods, priorContext } from './settled.mjs'
import { realpathSync } from "node:fs"
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { EndCheck, Relations, checks } from './execution.mjs'
import { transfers } from './transfer.mjs'

const pf = (gain, loss) => loss ? gain / loss : gain ? Infinity : null

// Distribute one intended unit over simultaneous alternatives BEFORE exits.
// DCA reserves six units of capacity (1 + 2.5 + 2.5) from the outset.
function book() {
  return { orders: 0, records: 0, legs: 0, partials: 0, volume: 0,
    gain: 0, loss: 0, net: 0, peak: 0, dd: 0, symbols: new Set() }
}

export function simulate(rows, readBars, from = 2880) {
  if (!Number.isSafeInteger(from) || from < 0) throw Error('Invalid scoring start')
  const results = {}
  for (const cost of [.0011, .0016]) for (const mode of ['fixed', 'dca']) {
    const events = new Map(), books = new Map(), relations = new Relations()
    const time = i => {
      if (!events.has(i)) events.set(i, { opens: [], closes: [] })
      return events.get(i)
    }
    const seen = new Set()
    for (const row of rows) {
      if (row.cost !== cost) continue
      const cfg = transfers[row.id]
      const key = JSON.stringify([row.symbol, row.id])
      if (seen.has(key)) throw Error('Duplicate source')
      seen.add(key)
      const meta = { symbol: row.symbol, set: String(row.id), family: cfg.type,
        side: cfg.side, range: cfg.range, mode }
      const gate = new EndCheck(row.floor)
      const performance = new SettledPolicy(row.floor)
      let last = -1
      for (const x of row.candidates) {
        if (x.mode !== mode) continue
        if (x.entry <= last || x.exit < x.entry || x.exit >= readBars(row.symbol).length) throw Error('Invalid position order')
        last = x.exit
        const event = { meta, gate, performance, x, allocations: [] }
        time(x.entry).opens.push(event)
        time(x.exit).closes.push(event)
      }
    }
    for (const t of [...events.keys()].sort((a, b) => a - b)) {
      const { opens, closes } = events.get(t)
      const groups = new Map()
      for (const event of opens) {
        const { gate, meta } = event
        event.decision = gate.decide()
        event.snapshot = event.performance.decide(priorContext(readBars(meta.symbol), t, meta.side === 'long' ? 1 : -1))
        event.snapshots = relations.decide(meta)
        if (t < from) continue
        for (const check of checks) {
          if (!event.decision[check]) continue
          const group = [check, meta.symbol, meta.side].join('|')
          if (!groups.has(group)) groups.set(group, [])
          groups.get(group).push(event)
        }
      }
      for (const [group, entries] of groups) {
        const check = group.split('|')[0]
        const counted = new Set()
        for (const event of entries) {
          const allocate = (label, factor, partial = false) => {
            if (!factor) return
            const key = check + '/' + label
            if (!books.has(key)) books.set(key, book())
            const b = books.get(key)
            if (!counted.has(key)) { counted.add(key); b.orders++ }
            b.symbols.add(event.meta.symbol)
            b.records++
            event.allocations.push({ b, base: factor / entries.length / (mode === 'dca' ? 6 : 1), partial })
          }
          allocate('unit', 1)
          for (const method of methods) {
            if (method !== 'reference') allocate('settled/' + method, event.snapshot[method])
          }
          if (mode === 'fixed') allocate('halfExit', 1, true)
          for (const { scope, factors } of event.snapshots) {
            for (const [name, size] of Object.entries(factors)) {
              if (name !== 'unit') allocate(scope + '/' + name, size)
            }
          }
        }
      }
      const changes = new Map()
      for (const { gate, decision, x, meta, allocations, performance, snapshot } of closes) {
        performance.settle(snapshot, x.net)
        gate.settle(x.net, decision)
        let half
        for (const { b, base, partial } of allocations) {
          const volume = base * x.volume
          let net = x.net
          if (partial) {
            if (half === undefined) {
              half = null
              const bars = readBars(meta.symbol)
              const side = meta.side === 'long' ? 1 : -1
              const entry = bars[x.entry].open
              // Only an earlier completed candle may trigger the next-open scale-out.
              // Execute at the open before evaluating that minute’s intrabar high and low.
              for (let j = x.entry + 1; j <= x.exit; j++) {
                if (side * (bars[j - 1].close / entry - 1) >= cost) {
                  half = side * (bars[j].open / entry - 1) - cost
                  break
                }
              }
            }
            if (half !== null) { net = (net + half) / 2; b.partials++ }
          }
          b.legs += x.legs
          b.volume += volume
          b.gain += Math.max(net * volume, 0)
          b.loss += Math.max(-net * volume, 0)
          changes.set(b, (changes.get(b) ?? 0) + net * volume)
        }
      }
      for (const [b, change] of changes) {
        b.net += change
        b.peak = Math.max(b.peak, b.net)
        b.dd = Math.max(b.dd, b.peak - b.net)
      }
      relations.settle(closes.map(e => ({ snapshots: e.snapshots, net: e.x.net })))
    }
    for (const name of checks) if (!books.has(name + '/unit')) books.set(name + '/unit', book())
    results[mode + '/' + Math.round(cost * 10000)] = Object.fromEntries([...books].map(([key, b]) =>
      [key, { ...b, symbols: [...b.symbols].sort(), pf: pf(b.gain, b.loss) }]))
  }
  return results
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [, , dir, input, output, from] = process.argv
  const rows = JSON.parse(readFileSync(input))
  const cache = new Map()
  const results = simulate(rows, symbol => {
    if (!/^[A-Za-z0-9_-]+$/.test(symbol)) throw Error('Invalid symbol')
    if (!cache.has(symbol)) cache.set(symbol, JSON.parse(readFileSync(join(dir, symbol + '.json'))))
    return cache.get(symbol)
  }, from === undefined ? 2880 : Number(from))
  writeFileSync(output, JSON.stringify(results, (_, x) => x === Infinity ? 'Infinity' : x))
}
