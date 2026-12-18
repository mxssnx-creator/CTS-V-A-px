// Signed, disjoint, newest Last then Short then Long. Zero has one identity.
const short = [0, 4, 8, 12, -4, -8]
const last = [0, 1, 2, 3, 4, 5, 6, -1, -2, -3, -4, -5, -6]
function grid(longs) {
  return Object.freeze(longs.flatMap(l => short.flatMap(s => last.map(n =>
    Object.freeze({ long: l, short: s, last: n, id: [l, s, n].join('/') })))))
}
const child = grid([0, 12, 24])
export const grids = Object.freeze([grid([10, 20, 30, 40, 50]), child, child,
  Object.freeze([12, 24].map(long => Object.freeze({ long, short: 0, last: 0, id: long + '/0/0' })))])
const retention = [68, 42, 42, 24]
export const stages = ['Base', 'Main', 'Real', 'Final']

// A zero-only child is a transparent continuation of a qualified parent.
// Its pass contributes no fabricated PF observations.
const zero = [0, 0]
function evaluate(history, depth, floor) {
  const yes = new Map()
  if (depth === 3 && history.length < 12) return yes
  const memo = new Map()
  function block(offset, signed) {
    if (!signed) return zero
    const key = offset * 128 + signed
    if (memo.has(key)) return memo.get(key)
    let g = 0, l = 0
    for (let i = offset; i < offset + Math.abs(signed); i++) {
      const net = signed < 0 ? -history[i] : history[i]
      if (net > 0) g += net
      else l -= net
    }
    const result = g > l && g >= floor * l ? [g, l] : null
    memo.set(key, result)
    return result
  }
  for (const p of grids[depth]) {
    const n = Math.abs(p.last), s = Math.abs(p.short)
    if (n + s + p.long > history.length) continue
    const a = block(0, p.last)
    if (!a) continue
    const b = block(n, p.short)
    if (!b) continue
    const c = block(n + s, p.long)
    if (c) yes.set(p.id, [a[0] + b[0] + c[0], a[1] + b[1] + c[1]])
  }
  return yes
}

const empty = () => ({ samples: 0, gp: 0, gl: 0, history: [], groups: [], pending: new Set() })
const stats = () => stages.map(() => ({ evaluated: 0, passed: 0, validationGain: 0,
  validationLoss: 0, closed: 0, gain: 0, loss: 0, volume: 0 }))
const pf = (gain, loss) => loss ? gain / loss : gain ? Infinity : null

// One book per exact symbol, side, indication, range, bracket and coordination.
// Equivalent sibling paths share immutable snapshots. On divergence only the
// passing subset advances. A group always retains the exact config identities.
export class StageBook {
  #root = empty()
  #active = new Map()
  #watermark = -1
  #stats = stats()
  #floors
  #edge
  constructor(floors, edge = null) {
    if (edge && (!Number.isSafeInteger(edge.minSamples) || edge.minSamples < 1 ||
        !Number.isFinite(edge.minPf) || edge.minPf < 1)) throw Error('Invalid Edge settings')
    this.#edge = edge && { minSamples: edge.minSamples, minPf: edge.minPf }
    if (!Array.isArray(floors) || floors.length !== 4 ||
      !Array.from(floors).every(x => Number.isFinite(x) && x >= 1)) throw Error('Invalid stage floors')
    this.#floors = [...floors]
  }

  open(id, volume = 1, measured = true) {
    if (!Number.isSafeInteger(id) || id < 0 || !Number.isFinite(volume) || volume <= 0) throw Error('Invalid entry')
    if (id <= this.#watermark) return null
    this.#watermark = id
    const counts = [0, 0, 0, 0]
    const advance = (node, depth, weight) => {
      const pending = new Set(node.pending)
      pending.add(id)
      const edge = this.#edge
      const eligible = !edge || (node.samples >= edge.minSamples && node.gp > node.gl &&
        node.gp >= edge.minPf * node.gl)
      const accepted = eligible ? evaluate(node.history, depth, this.#floors[depth]) : new Map()
      const row = this.#stats[depth]
      counts[depth] += weight * accepted.size
      if (measured) {
        row.evaluated += weight * grids[depth].length
        row.passed += weight * accepted.size
        for (const [g, l] of accepted.values()) {
          row.validationGain += weight * g
          row.validationLoss += weight * l
        }
      }
      if (depth === 3 || !accepted.size) return { ...node, pending }
      const groups = []
      for (const group of node.groups) {
        const admitted = [], idle = []
        for (const key of group.keys) (accepted.delete(key) ? admitted : idle).push(key)
        if (idle.length) groups.push({ keys: idle, child: group.child })
        if (admitted.length) groups.push({ keys: admitted,
          child: advance(group.child, depth + 1, weight * admitted.length) })
      }
      if (accepted.size) groups.push({ keys: [...accepted.keys()],
        child: advance(empty(), depth + 1, weight * accepted.size) })
      return { ...node, groups, pending }
    }
    this.#root = advance(this.#root, 0, 1)
    this.#active.set(id, { volume, measured, counts })
    return [...counts]
  }

  close(id, netReturn) {
    const order = this.#active.get(id)
    if (!order) return false
    const net = netReturn * order.volume
    if (!Number.isFinite(netReturn) || !Number.isFinite(net)) throw Error('Invalid settlement')
    const settle = (node, depth) => {
      if (!node.pending.has(id)) return node
      const pending = new Set(node.pending)
      pending.delete(id)
      return { pending, samples: node.samples + 1,
        gp: node.gp + Math.max(net, 0), gl: node.gl + Math.max(-net, 0), history: [net, ...node.history.slice(0, retention[depth] - 1)],
        groups: node.groups.map(g => ({ keys: g.keys, child: settle(g.child, depth + 1) })) }
    }
    this.#root = settle(this.#root, 0)
    this.#active.delete(id)
    if (order.measured) order.counts.forEach((n, d) => {
      const row = this.#stats[d]
      row.closed += n
      row.volume += n * order.volume
      row.gain += n * Math.max(0, net)
      row.loss += n * Math.max(0, -net)
    })
    return true
  }

  inspect(path = []) {
    let node = this.#root
    for (const key of path) {
      node = node.groups.find(g => g.keys.includes(key))?.child
      if (!node) return null
    }
    return { history: [...node.history], pending: [...node.pending] }
  }

  report() {
    return this.#stats.map((r, i) => ({ stage: stages[i], ...r,
      validationPF: pf(r.validationGain, r.validationLoss), settledPF: pf(r.gain, r.loss) }))
  }
}

// directionalTapes guarantees non-overlap within each symbol/side/bracket.
export function replayStages(tape, fold, cost, floor) {
  const book = new StageBook([floor, floor, floor, floor])
  const [, from, end] = fold
  let gain = 0, loss = 0, closes = 0, peak = 0, dd = 0, previous = -1
  for (const [entry, exit, gross] of tape) {
    if (entry >= end) break
    if (entry <= previous || exit < entry) throw Error('Expected non-overlapping directional positions')
    previous = exit
    const counts = book.open(entry, 1, entry >= from)
    if (exit >= end) break
    const net = gross - cost
    book.close(entry, net)
    if (entry < from || !counts[3]) continue
    // A single position may be validated by many paths. Count its notional once.
    closes++
    gain += Math.max(net, 0)
    loss += Math.max(-net, 0)
    peak = Math.max(peak, gain - loss)
    dd = Math.max(dd, peak - (gain - loss))
  }
  return { floor, lanes: book.report(), selected: { closes, gain, loss, dd, pf: pf(gain, loss) } }
}
