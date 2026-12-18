import { grids, stages } from './progression.mjs'

const pf = (gain, loss) => loss ? gain / loss : gain ? Infinity : null
const zero = [0, 0]

// Offline counterpart of StageBook. The tape is sorted and non-overlapping per side.
// Groups preserve multiplicity across identical admissions. A report never expands
// a path into another order. No future settlement contributes to a decision.
export function batch(tape, fold, cost, floor, policy = {}) {
  const [, from, end] = fold
  if (!(Number.isFinite(floor) && floor >= 1 && Number.isFinite(cost) && cost >= 0))
    throw Error('Invalid cost or floor')
  const { edge, split, trace = false } = policy
  if (edge && (!Number.isSafeInteger(edge.minSamples) || edge.minSamples < 1 ||
      !Number.isFinite(edge.minPf) || edge.minPf < 1)) throw Error('Invalid Edge settings')
  const raw = tape.filter(x => x[1] < end)
  const values = raw.map(([entry, exit, gross], i) => {
    if (!Number.isSafeInteger(entry) || !Number.isSafeInteger(exit) || exit < entry ||
      (i && raw[i - 1][1] >= entry) || !Number.isFinite(gross)) throw Error('Invalid directional tape')
    return gross - cost
  })
  const selected = new Set()
  let inputs = new Map([['root', { ids: raw.map((_, i) => i), weight: 1 }]])
  const lanes = []
  for (const [depth, grid] of grids.entries()) {
    const outputs = new Map()
    let passed = 0, evaluated = 0, gain = 0, loss = 0, validationGain = 0, validationLoss = 0, filtered = 0
    for (const { ids, weight } of inputs.values()) {
      if (!trace && raw[ids.at(-1)]?.[0] < from) continue
      const children = new Map()
      let gp = 0, gl = 0
      for (let j = 0; j < ids.length; j++) {
        const id = ids[j], measured = raw[id][0] >= from
        if (measured) evaluated += weight * grid.length
        if (j) {
          const prior = values[ids[j - 1]]
          gp += Math.max(0, prior)
          gl += Math.max(0, -prior)
        }
        // CTS-K-N lifetime gate reads the parent tape, never its own filtered output.
        if (edge && (!edge.depths || edge.depths.includes(depth)) &&
          (j < edge.minSamples || gp <= gl || gp < gl * edge.minPf)) {
          if (measured) filtered += weight * grid.length
          continue
        }
        // Two equal elapsed-time windows, each with a separate minimum sample count.
        if (split && depth === 0) {
          const middle = (fold[0] + raw[id][0]) / 2
          let n = 0, g = 0, l = 0
          while (n < j && raw[ids[n]][1] < middle) {
            const v = values[ids[n++]]
            g += Math.max(0, v)
            l += Math.max(0, -v)
          }
          if (n < 3 || j - n < 3 || g <= l || g < floor * l ||
              gp - g <= gl - l || gp - g < floor * (gl - l)) {
            if (measured) filtered += weight * grid.length
            continue
          }
        }
        if (depth === 3 && j < 12) continue
        const memo = new Map()
        function block(offset, signed) {
          if (!signed) return zero
          const k = offset * 128 + signed
          if (memo.has(k)) return memo.get(k)
          let g = 0, l = 0
          for (let i = offset; i < offset + Math.abs(signed); i++) {
            const v = values[ids[j - 1 - i]] * Math.sign(signed)
            if (v > 0) g += v
            else l -= v
          }
          const result = g > l && g >= l * floor ? [g, l] : null
          memo.set(k, result)
          return result
        }
        for (const p of grid) {
          const n = Math.abs(p.last), s = Math.abs(p.short)
          if (j < n + s + p.long) continue
          const a = block(0, p.last)
          if (!a) continue
          const b = block(n, p.short)
          if (!b) continue
          const c = block(n + s, p.long)
          if (!c) continue
          if (measured) {
            passed += weight
            gain += weight * Math.max(0, values[id])
            loss += weight * Math.max(0, -values[id])
            validationGain += weight * (a[0] + b[0] + c[0])
            validationLoss += weight * (a[1] + b[1] + c[1])
          }
          if (depth === 3) selected.add(id)
          else {
            if (!children.has(p)) children.set(p, [])
            children.get(p).push(id)
          }
        }
      }
      for (const arr of children.values()) {
        const key = arr.join(',')
        if (!outputs.has(key)) outputs.set(key, { ids: arr, weight })
        else outputs.get(key).weight += weight
      }
    }
    lanes.push({ stage: stages[depth], passed, evaluated, filtered, gain, loss, validationGain,
      validationLoss, validationPF: pf(validationGain, validationLoss), settledPF: pf(gain, loss),
      closed: passed, volume: passed })
    inputs = outputs
  }
  let gain = 0, loss = 0, closes = 0, peak = 0, dd = 0
  const indices = [...selected].sort((a, b) => a - b)
  for (const i of indices) {
    if (raw[i][0] < from) continue
    closes++
    gain += Math.max(values[i], 0)
    loss += Math.max(-values[i], 0)
    peak = Math.max(peak, gain - loss)
    dd = Math.max(dd, peak - (gain - loss))
  }
  return { floor, lanes, selected: { closes, gain, loss, dd, pf: pf(gain, loss) },
    ...(trace ? { indices } : {}) }
}
