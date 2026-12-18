import test from 'node:test'
import assert from 'node:assert/strict'
import { observeMinute } from './signals.mjs'
import { adaptiveProfiles, controls, adaptiveDirection, addToBasket } from './adaptive.mjs'

const minute = 60000
function rising(rate = .01) {
  const state = {}
  for (let i = 0; i < 720; i++) {
    const close = 100 + i * rate
    observeMinute(state, { timestamp: i * minute, open: close - rate, close,
      high: close + .001, low: close - .001, volume: 100 })
  }
  return state
}
const signal = (s, family, basket, period = 10) =>
  adaptiveDirection(s, adaptiveProfiles.find(p => p.family === family && p.period === period), basket)

test('distinct profiles, aligned controls, acceleration, adaptive selection and stale frame rejection', () => {
  assert.equal(new Set([...controls, ...adaptiveProfiles].map(p => p.id)).size, 14)
  const s = rising()
  for (const p of controls) assert.equal(adaptiveDirection(s, p), 1)
  for (const period of [10, 20]) {
    s.frames[1].metrics[period].recent = .01
    assert.equal(signal(s, 'acceleration', null, period), 1)
    assert.equal(signal(s, 'adaptive', null, period), 1)
  }
  s.frames[30].asOf -= 30 * minute
  assert.equal(signal(s, 'acceleration', null, 20), 0)
  assert.equal(signal(s, 'acceleration'), 1)
  observeMinute(s, { timestamp: 721 * minute, open: 100, close: 100, high: 100, low: 100, volume: 1 })
  for (const p of adaptiveProfiles) assert.equal(adaptiveDirection(s, p), 0)
})

test('relative strength requires a synchronized peer, excludes self and rejects laggards', () => {
  const s = rising(), peer = rising(.008)
  const basket = new Map()
  addToBasket(basket, s)
  assert.equal(signal(s, 'relative', basket), 0)
  addToBasket(basket, peer)
  assert.equal(signal(s, 'relative', basket), 1)
  assert.equal(signal(peer, 'relative', basket), 0)
  basket.clear()
  assert.equal(signal(s, 'relative', basket), 0)
})

test('breakout requires activity and reversal needs a one-sided sweep and reclaim', () => {
  const s = rising(), f = s.frames[1], m = f.metrics[10]
  assert.equal(signal(s, 'expansion'), 0)
  Object.assign(m, { volume: 2, expansion: 2, activity: 1 })
  assert.equal(signal(s, 'expansion'), 1)
  m.efficiency = .1
  m.preceding = -.01
  Object.assign(f.history.at(-1), { low: 106, high: 107.17, open: 107, close: 107.16 })
  assert.equal(signal(s, 'reclaim'), 1)
  assert.equal(signal(s, 'adaptive'), 1)
  f.history.at(-1).high = 108
  assert.equal(signal(s, 'reclaim'), 0)
})

test('mirrored short conditions', () => {
  const s = rising()
  for (const frame of Object.values(s.frames)) frame.metrics[10].trend = -1
  const f = s.frames[1], m = f.metrics[10]
  Object.assign(m, { volume: 2, expansion: 2, activity: 1, breakout: -1, recent: -.01 })
  assert.equal(signal(s, 'expansion'), -1)
  assert.equal(signal(s, 'acceleration'), -1)
  Object.assign(f.history.at(-1), { low: 107.10, high: 108, open: 107.16, close: 107.12 })
  assert.equal(signal(s, 'reclaim'), -1)
})
