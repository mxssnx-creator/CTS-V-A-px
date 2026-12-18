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
  return ({ time, opens = [], fills = [], closes = [], cancellations = [], report = [] }) => {
    if (!Number.isSafeInteger(time) || time <= lastTime) throw Error('Out-of-order cycle')
    lastTime = time
    const intents = [], live = []
    for (const { source, meta, floor, volume, context } of opens) {
      if (!Number.isSafeInteger(source) || source <= lastSource) throw Error('Duplicate or unordered source')
      lastSource = source
      const { id, intent } = pipeline.open(meta, floor, volume, context)
      refs.set(source, { id, shadow: true, live: !!intent })
      if (intent) intents.push({ ...intent, source })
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
    pipeline.settleBatch(closes.map(({ source, net }) => {
      const row = resolve(source)
      if (!row.shadow) throw Error('Duplicate close')
      row.shadow = false
      return { id: row.id, net }
    }))
    for (const source of [...closes.map(x => x.source), ...fills.map(x => x.source), ...cancellations]) {
      const row = refs.get(source)
      if (row && !row.live && !row.shadow) refs.delete(source)
    }
    return { time, intents, live, tracked: refs.size, reports: report.map(meta => pipeline.report(meta)) }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [, , check, sizing, scope, settled] = process.argv
  const processCycle = createProcessor({ check, sizing, scope, settled })
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!line.trim()) continue
    const result = processCycle(JSON.parse(line))
    console.log(JSON.stringify(result, (_, x) => x === Infinity ? 'Infinity' : x))
  }
}
