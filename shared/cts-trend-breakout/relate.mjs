// One immutable state per terminal lane and exact source set. Steps are
// captured at entry, including simultaneous entries. Only closes train.
export const unitPlan = Object.freeze({ ratio: 0, skip: 0, active: false })
export const relatePlans = Object.freeze(Array.from({ length: 7 }, (_, skip) =>
  [.05, .1, .2, .4, .6].flatMap(ratio => (skip ? [false,true] : [false]).map(active =>
    Object.freeze({ ratio, skip, active })))).flat())

export function multiplier(plan, losses) {
  if (losses < plan.skip) return plan.active ? 0 : 1
  return Math.min(2, 1 + plan.ratio * (losses - plan.skip))
}

const tables = relatePlans.map(p => Array.from({length: 28}, (_, i) => multiplier(p, i)))
// Judge improvement on two consecutive halves. Never lower observed PF,
// sacrifice over 40% of orders or more than double initial notional.
export function chooseRelate(history) {
  const n = history.length
  if (n < 12) return unitPlan
  let best = unitPlan, score = 0
  let baseGain = 0, baseLoss = 0, equity = 0, peak = 0, baseDD = 0
  for (const { net } of history) {
    if (net > 0) baseGain += net
    else baseLoss -= net
    equity += net
    peak = Math.max(peak, equity)
    baseDD = Math.max(baseDD, peak - equity)
  }
  if (!baseLoss || !baseGain) return best
  const mid = Math.floor(n / 2)
  for (let k = 0; k < tables.length; k++) {
    const sizes = tables[k]
    let g = 0, l = 0, count = 0, sum = 0, top = 0, dd = 0, extra = 0
    let delta = 0, first = 0
    for (let j = 0; j < n; j++) {
      const row = history[j], f = sizes[Math.min(27, row.step)]
      if (f) count++
      const v = row.net * f
      if (v > 0) g += v
      else l -= v
      sum += v
      top = Math.max(top, sum)
      dd = Math.max(dd, top - sum)
      extra += Math.max(0, f - 1)
      delta += v - row.net
      if (j === mid - 1) { first = delta; delta = 0 }
    }
    if (first <= 0 || delta <= 0 || count < .6 * n || g <= 1.05 * l ||
        g * baseLoss <= baseGain * l || dd > baseDD * 1.25) continue
    const merit = (Math.min(first, delta) + .25 * (first + delta) -
      Math.max(0, dd - baseDD)) * count / (n + extra)
    if (merit > score) { best = relatePlans[k]; score = merit }
  }
  return best
}

export const initialRelate = Object.freeze({ losses: 0, history: Object.freeze([]),
  plan: unitPlan, since: 0 })
export function settleRelate(state, step, net) {
  if (!Number.isFinite(net) || !Number.isSafeInteger(step) || step < 0) throw Error('Invalid Relate close')
  const history = state.history.slice(-35)
  history.push({step, net})
  const losses = net > 0 ? 0 : state.losses + Number(net < 0)
  // Freeze settings for a complete loss cycle. Flats leave the streak intact.
  const review = net > 0 && state.since >= 11
  return { losses, history, since: review ? 0 : state.since + 1,
    plan: review ? chooseRelate(history) : state.plan }
}

// Equivalent fast path for chronological non-overlapping replay.
export function accumulateLane(ids, weight, outcomes, additions, audit) {
  if (ids.length <= 12) return
  const history = []
  let step = 0, plan = unitPlan, since = 0
  for (let j = 0; j < ids.length; j++) {
    const i = ids[j], net = outcomes[i]
    if (plan.ratio) {
      const size = multiplier(plan, step)
      additions[i] += weight * (size - 1)
      if (audit) audit(i, plan, step, size, weight)
    }
    history.push({step,net})
    if (history.length > 36) history.shift()
    since++
    if (net < 0) step++
    if (net > 0) {
      step = 0
      if (since >= 12 && j + 1 < ids.length) {
        plan = chooseRelate(history)
        since = 0
      }
    }
  }
}
