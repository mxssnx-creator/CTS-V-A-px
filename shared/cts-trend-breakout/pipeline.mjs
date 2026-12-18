import { TrailBook } from './trailing.mjs'
import { realpathSync } from "node:fs"
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { ExecutionPipeline } from './execution.mjs'

// Each JSON line is a complete timestamp. Decide all opens first, then settle.
// Source IDs must be unique and monotonically increasing for the stream.
export function createProcessor(policy) {
  const pipeline = new ExecutionPipeline(policy)
  let lastTime = -1, lastSource = -1
  const refs = new Map()
  const resolve = key => {
    const item = refs.get(key)
    if (!item) throw Error('Unknown source position')
    return item
  }
  return ({ time, opens = [], candles = [], fills = [], closes = [], cancellations = [], report = [] }) => {
    if (!Number.isSafeInteger(time) || time <= lastTime) throw Error('Out-of-order cycle')
    lastTime = time
    const intents = [], live = [], stops = []
    for (const { source, meta, floor, volume, context, entryPrice, cost } of opens) {
      if (!Number.isSafeInteger(source) || source <= lastSource) throw Error('Duplicate or unordered source')
      lastSource = source
      const { id, intent, counts, trailing } = pipeline.open(meta, floor, volume, context)
      const trail = counts[3] && policy.trailing && policy.trailing !== 'off' && entryPrice !== undefined
        ? new TrailBook(meta.side,entryPrice,cost,trailing) : null
      refs.set(source, { id, shadow: true, live: !!intent, trail })
      if (intent) intents.push({ ...intent, source })
    }
    for (const {source, bar} of candles) {
      const row = resolve(source)
      if (!row.shadow) throw Error('Closed source')
      if (!row.trail) continue
      if (bar.timestamp + 60000 > time) throw Error('Incomplete trailing candle')
      const update = row.trail.advance(bar)
      if (update && row.live) stops.push({source, ...update})
    }
    for (const { source, ...fill } of fills) {
      const row = resolve(source)
      if (!row.live) throw Error('No corresponding execution intent')
      const result = pipeline.venueFill(row.id, fill)
      if (result) {
        row.live = false
        live.push({ ...result, source })
      }
    }
    for (const source of cancellations) {
      const row = resolve(source)
      if (!pipeline.cancelUnfilled(row.id)) throw Error('Cannot cancel filled or unknown order')
      row.live = false
    }
    const seen = new Set()
    pipeline.settleBatch(closes.map(({ source, net, trailingReturns }) => {
      const row = resolve(source)
      if (!row.shadow || seen.has(source)) throw Error('Duplicate close')
      seen.add(source)
      return { id: row.id, net, trailingReturns: row.trail ? row.trail.results(net) : trailingReturns }
    }))
    for (const source of seen) resolve(source).shadow = false
    for (const source of [...closes.map(x => x.source), ...fills.map(x => x.source), ...cancellations]) {
      const row = refs.get(source)
      if (row && !row.live && !row.shadow) refs.delete(source)
    }
    return { time, intents, live, stops, tracked: refs.size, reports: report.map(meta => pipeline.report(meta)) }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [, , check, sizing, scope, settled, trailing] = process.argv
  const processCycle = createProcessor({ check, sizing, scope, settled, trailing })
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!line.trim()) continue
    const result = processCycle(JSON.parse(line))
    console.log(JSON.stringify(result, (_, x) => x === Infinity ? 'Infinity' : x))
  }
}
