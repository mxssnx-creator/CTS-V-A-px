import { initialRelate, multiplier, settleRelate } from './relate.mjs'
// Signed, disjoint, newest Last or Pause then Short then Long.
const shorts = [0, 4, 8, 12, -4, -8]
const last = [0, 1, 2, 3, 4, 5, 6, -1, -2, -3, -4, -5, -6]
const pauses = [1, 2, 3, 4, -1, -2, -3, -4]
function grid(longs, type) {
  const values = type === 'Pause' ? pauses : last
  return Object.freeze(longs.flatMap(long => shorts.flatMap(short => values.flatMap(last => {
    const id = [long, short, last].join('/')
    if (type !== 'Pause') return Object.freeze({ long, short, last, type, id })
    return [1,2,3,4,5].map(pause => Object.freeze({ long, short, last, type, pause,
      id: 'Pause/' + id + (pause === 1 ? '' : '/' + pause) }))
  }))))
}
const final = Object.freeze([12, 24].map(long =>
  Object.freeze({ long, short: 0, last: 0, type: 'Last', id: long + '/0/0' })))
const base = [10, 20, 30, 40, 50], child = [0, 12, 24]
export const originalGrids = Object.freeze([base, child, child].map(x => grid(x, 'Last')).concat([final]))
export const grids = Object.freeze([base, child, child].map((x, i) =>
  Object.freeze([...originalGrids[i], ...grid(x, 'Pause')])).concat([final]))
const retention = [68, 42, 42, 24]
export const stages = ['Base', 'Main', 'Real', 'Final']

// Compile once per grid. Each latest-window condition and each Short block
// gates its entire subtree. No per-order Cartesian product is materialized.
const plans = new Map()
for (const grid of new Set([...originalGrids, ...grids])) {
  const groups = new Map()
  for (const p of grid) {
    const key = p.type + p.last
    if (!groups.has(key)) groups.set(key, { pause: p.type === 'Pause', last: p.last, byShort: new Map() })
    const { byShort } = groups.get(key)
    if (!byShort.has(p.short)) byShort.set(p.short, [])
    byShort.get(p.short).push(p)
  }
  plans.set(grid, [...groups.values()])
}

const zero = [0, 0]
// read(0) is the newest settled parent outcome. Pause reserves N observations
// for the veto only. They never enter validation gains or losses.
// One clock per parent snapshot. A run can arm each eligible config once.
// Copy on first change so idle siblings retain their previous countdown.
export function matchGrid(grid, count, read, floor, accept, clock = new Map(), runStart = 0) {
  let next = clock
  if (grid === final && count < 12) return clock
  const memo = new Map()
  function block(offset, signed) {
    if (!signed) return zero
    const key = offset * 128 + signed
    const cached = memo.get(key)
    if (cached !== undefined) return cached
    let g = 0, l = 0
    for (let i = offset; i < offset + Math.abs(signed); i++) {
      const net = signed < 0 ? -read(i) : read(i)
      if (net > 0) g += net
      else l -= net
    }
    const result = g > l && g >= floor * l ? [g, l] : null
    memo.set(key, result)
    return result
  }
  let streak = 0
  if (count) {
    const sign = Math.sign(read(0))
    if (sign) {
      streak = sign
      for (let i = 1; i < Math.min(count, 4) && Math.sign(read(i)) === sign; i++) streak += sign
    }
  }
  for (const { pause, last, byShort } of plans.get(grid)) {
    const n = Math.abs(last)
    if (count < n) continue
    const triggered = pause && (last > 0 ? streak >= last : streak <= last)
    const a = pause ? zero : block(0, last)
    if (!a) continue
    for (const [short, lanes] of byShort) {
      const offset = n + Math.abs(short)
      if (count < offset) continue
      const b = block(n, short)
      if (!b) continue
      // Adjacent Pause variants have identical evidence but separate clocks.
      let priorLong = -1, c
      for (const p of lanes) {
        if (count < offset + p.long) break
        if (p.long !== priorLong) {
          priorLong = p.long
          c = block(offset, p.long)
        }
        if (!c) continue
        if (pause) {
          const prior = clock.get(p)
          const arm = triggered && prior?.run !== runStart
          const left = prior?.left || (arm ? p.pause : 0)
          if (left) {
            if (next === clock) next = new Map(clock)
            // A new run during a pause cannot extend that pause.
            next.set(p, { run: triggered ? runStart : prior.run, left: left - 1 })
            continue
          }
        }
        accept(p, a[0] + b[0] + c[0], a[1] + b[1] + c[1])
      }
    }
  }
  return next
}

const empty = () => ({ clock: new Map(), runStart: 0, samples: 0, gp: 0, gl: 0, history: [], groups: [], pending: new Set() })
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
  #grids
  #relate
  constructor(floors, edge = null, { pause = true, relate = false } = {}) {
    this.#relate = relate
    this.#grids = pause ? grids : originalGrids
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
    // Every path reaching the same immutable snapshot has the same decision.
    // Sum multiplicities before advancing it, then split idle paths by reference.
    const initial = empty()
    let allocated = 0
    const terminal = { pending: new Map(), state: initialRelate }
    const admitLeaf = (map, prior, weight) => {
      const {state} = prior
      allocated += weight * multiplier(state.plan, state.losses)
      if (!map.has(prior)) map.set(prior, { state, pending: new Map(prior.pending).set(id,state.losses) })
      return map.get(prior)
    }
    let inputs = new Map()
    const schedule = (map, prior, weight) => {
      let task = map.get(prior)
      if (!task) {
        const next = { ...prior, pending: new Set(prior.pending).add(id) }
        map.set(prior, task = { next, weight: 0 })
      }
      task.weight += weight
      return task.next
    }
    const root = schedule(inputs, this.#root, 1)
    for (let depth = 0; depth < 4 && inputs.size; depth++) {
      const outputs = new Map(), grid = this.#grids[depth], row = this.#stats[depth]
      for (const [node, { next, weight }] of inputs) {
        if (measured) row.evaluated += weight * grid.length
        const edge = this.#edge
        if (edge && (node.samples < edge.minSamples || node.gp <= node.gl ||
          node.gp < edge.minPf * node.gl)) continue
        if (depth === 3 && node.history.length < 12) continue
        const accepted = new Set()
        next.clock = matchGrid(grid, node.history.length, i => node.history[i], this.#floors[depth], (p, g, l) => {
          accepted.add(p.id)
          if (measured) {
            row.validationGain += weight * g
            row.validationLoss += weight * l
          }
        }, node.clock, node.runStart)
        counts[depth] += weight * accepted.size
        if (measured) row.passed += weight * accepted.size
        if (!accepted.size || (depth === 3 && !this.#relate)) continue
        const send = depth === 3 ? admitLeaf : schedule
        const groups = []
        for (const group of node.groups) {
          const admitted = [], idle = []
          for (const key of group.keys) (accepted.delete(key) ? admitted : idle).push(key)
          if (!admitted.length) groups.push(group)
          else {
            if (idle.length) groups.push({ keys: idle, child: group.child })
            groups.push({ keys: idle.length ? admitted : group.keys,
              child: send(outputs, group.child, weight * admitted.length) })
          }
        }
        if (accepted.size) groups.push({ keys: [...accepted],
          child: send(outputs, depth === 3 ? terminal : initial, weight * accepted.size) })
        next.groups = groups
      }
      inputs = outputs
    }
    this.#root = root
    const factor = this.#relate && counts[3] ? Math.min(2,allocated / counts[3]) : 1
    this.#active.set(id, { volume, measured, counts, factor })
    return [...counts]
  }

  relateFactor(id) { return this.#active.get(id)?.factor }

  close(id, netReturn, relateReturn = netReturn) {
    const order = this.#active.get(id)
    if (!order) return false
    const net = netReturn * order.volume
    if (!Number.isFinite(relateReturn) || !Number.isFinite(netReturn) || !Number.isFinite(net)) throw Error('Invalid settlement')
    const settled = new Map(), finalStates = new Map()
    const settle = (node, depth) => {
      if (!node.pending.has(id)) return node
      if (settled.has(node)) return settled.get(node)
      if (depth === 4) {
        const pending = new Map(node.pending)
        const state = settleRelate(node.state, pending.get(id), relateReturn)
        pending.delete(id)
        const next = { pending, state }
        settled.set(node, next)
        return next
      }
      const pending = new Set(node.pending)
      pending.delete(id)
      // Copy once: a sibling may still reference the old snapshot.
      const history = new Array(Math.min(retention[depth], node.history.length + 1))
      history[0] = net
      for (let i = 1; i < history.length; i++) history[i] = node.history[i - 1]
      const next = { pending, clock: node.clock,
        runStart: Math.sign(net) === Math.sign(node.history[0]) ? node.runStart : node.samples,
        samples: node.samples + 1,
        gp: node.gp + Math.max(net, 0), gl: node.gl + Math.max(-net, 0), history,
        groups: node.groups.map(g => g.child.pending.has(id)
          ? { keys: g.keys, child: settle(g.child, depth + 1) } : g) }
      // With no Relate overlay there is no state below Final. Equal settled
      // snapshots can share storage until a future open splits them again.
      if (depth === 3 && !this.#relate && !pending.size) {
        const key = [next.samples,next.gp,next.gl,...next.history].join(',')
        const same = finalStates.get(key)
        if (same) {
          settled.set(node, same)
          return same
        }
        finalStates.set(key, next)
      }
      settled.set(node, next)
      return next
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
    if (node.state) return { plan: node.state.plan, losses: node.state.losses,
      history: node.state.history.map(row => ({...row})), pending: [...node.pending.keys()] }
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
