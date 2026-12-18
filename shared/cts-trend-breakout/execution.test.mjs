import test from 'node:test'
import assert from 'node:assert/strict'
import { EndCheck, Relations, FillBook, ExecutionMirror } from './execution.mjs'
import { simulate } from './end-study.mjs'

const meta = { set: '1', symbol: 'A', side: 'long', mode: 'fixed', family: 'rsi', range: 'Short' }
const row = { id: 1, symbol: 'A', floor: 1.1, cost: .0011 }
const wins = (n, v = .002) => Array.from({ length: n }, (_, i) =>
  ({ entry: i * 3, exit: i * 3 + 2, mode: 'fixed', legs: 0, volume: 1, net: v }))

test('exact warmups, strictly prior closes, rolling PF and recovery after rejection', () => {
  const g = new EndCheck(1.05)
  for (let i = 0; i < 32; i++) {
    const d = g.decide()
    assert.equal(d.last12, i >= 12)
    assert.equal(d.last24, i >= 24)
    assert.equal(d.last25, i >= 25)
    assert.equal(d.last32, false)
    g.settle(.002, d)
  }
  assert.ok(g.decide().robust && g.decide().auto && g.decide().last32)
  g.settle(-.1, g.decide())
  assert.equal(g.decide().last12, false)
  for (let i = 0; i < 12; i++) g.settle(.002, g.decide())
  assert.equal(g.decide().last12, true)
  assert.equal(g.decide().last24, false)
})

test('one exceptional gain cannot pass robust and small returns fail stress', () => {
  const g = new EndCheck(1.05)
  for (let i = 0; i < 24; i++) g.settle(i === 23 ? .1 : -.001, g.decide())
  assert.ok(g.decide().last24)
  assert.equal(g.decide().robust, false)
  const h = new EndCheck(1.05)
  for (let i = 0; i < 12; i++) h.settle(.0002, h.decide())
  assert.ok(h.decide().last12 && !h.decide().stress)
})

test('relations keep side and set independent and settle tied records as one observation', () => {
  const r = new Relations()
  for (let i = 0; i < 8; i++) {
    const snapshots = r.decide(meta)
    r.settle([{ snapshots, net: .01 }, { snapshots, net: .01 }])
  }
  assert.equal(r.decide(meta)[0].factors.block6, 1.6)
  assert.equal(r.decide({ ...meta, set: '2' })[0].factors.block6, 1)
  assert.equal(r.decide({ ...meta, set: '2' })[1].factors.block6, 1.6)
  assert.equal(r.decide({ ...meta, side: 'short' })[1].factors.block6, 1)
  assert.equal(r.decide({ ...meta, mode: 'dca' })[1].factors.block6, 1)
  r.settle([{ snapshots: r.decide(meta), net: -.002 }])
  assert.equal(r.decide(meta)[0].factors.axis4, .1)
  assert.equal(r.decide(meta)[0].factors.axis12, 0)
})

test('multiple entries, duplicate partials, rejected overfill and mirrored long/short accounting', () => {
  for (const sign of [1, -1]) {
    const f = new FillBook()
    f.open(1, sign === 1 ? 'long' : 'short')
    const fill = (fillId, qty, price, reduce = false) => f.fill(1, { fillId, qty, price, fee: .1, reduce })
    fill('a', 2, 100)
    fill('b', 1, 100 - 3 * sign)
    fill('c', 1, 100 + 2 * sign, true)
    assert.equal(fill('c', 1, 100 + 2 * sign, true), null)
    assert.equal(f.cancelUnfilled(1), false)
    assert.throws(() => fill('d', 3, 100, true))
    const result = fill('d', 2, 100 + sign, true)
    assert.equal(result.fills, 4)
    assert.ok(Math.abs(result.net * result.notional - 6.6) < 1e-10)
    assert.equal(f.active, 0)
  }
})

test('Exec intent and observed venue closes are independent and idempotent', () => {
  const engine = new ExecutionMirror({ check: 'last8', sizing: 'unit' })
  const enter = id => engine.admit({ id, meta, volume: 2, validated: true, floor: 1.1 })
  for (let i = 1; i <= 8; i++) {
    assert.equal(enter(i), null)
    assert.equal(engine.settleBatch([{id:i, net:.01},{id:i, net:.01}]), 1)
  }
  assert.equal(enter(9).volume, 2)
  assert.equal(enter(9), null)
  engine.settleBatch([{id:9,net:.01}])
  assert.equal(engine.report().live.pf, null)
  engine.venueFill(9, { fillId:'o',qty:1,price:100,fee:.1 })
  engine.venueFill(9, { fillId:'p',qty:.5,price:99,fee:.1,reduce:true })
  assert.equal(engine.report().live.closed, 0)
  engine.venueFill(9, { fillId:'x',qty:.5,price:99,fee:.1,reduce:true })
  assert.equal(engine.report().live.pf, 0)
  assert.equal(engine.report().executed.closed, 1)
  assert.equal(engine.report().shadow.closed, 9)
  enter(10)
  assert.equal(engine.cancelUnfilled(10), true)
})

test('same-symbol entries share initial exposure without counting extra orders', () => {
  const candidates = wins(30)
  const r = simulate([{...row, candidates},{...row,id:3,candidates}], () =>
    Array.from({length:90}, () => ({open:100,close:99})), 0)['fixed/11']
  assert.equal(r['last12/unit'].orders, 18)
  assert.equal(r['last12/unit'].volume, 18)
  assert.equal(r['last12/unit'].records, 36)
  assert.equal(r['last12/halfExit'].partials, 36)
})

import { ExecutionPipeline } from './execution.mjs'
import { batch } from './batch.mjs'
test('live-compatible streaming Edge agrees with the independent replay at every stage', () => {
  const edge = { minSamples: 12, minPf: 1.1 }
  const engine = new ExecutionPipeline({ check: 'reference', sizing: 'unit' }, edge)
  const tape = Array.from({ length: 52 }, (_, i) => [i, i, i % 11 === 0 ? -.01 : .003])
  const expected = batch(tape, [0, 0, 52], 0, 1.05, { edge, trace: true })
  const actual = []
  for (const [i, , net] of tape) {
    const {id, intent} = engine.open(meta, 1.05)
    if (intent) {
      actual.push(i)
      engine.cancelUnfilled(id)
    }
    engine.settleBatch([{id, net}])
  }
  const r = engine.report(meta)
  assert.ok(actual.length > 0)
  assert.deepEqual(actual, expected.indices)
  assert.deepEqual(r.stages.map(x => x.passed), expected.lanes.map(x => x.passed))
  assert.equal(r.openShadow, 0)
  assert.equal(r.account.live.closed, 0)
})

import { createProcessor } from './pipeline.mjs'
test('stream processor joins partial venue fills to the original intent after a shadow close', () => {
  const processCycle = createProcessor({ check: 'reference', sizing: 'unit' })
  for (let i = 1; i <= 48; i++) {
    const r = processCycle({ time: i, opens: [{ source: i, meta, floor: 1.05 }], closes: [{ source:i, net:.01 }] })
    assert.equal(r.tracked, 0)
  }
  const r = processCycle({ time: 49, opens: [{source:49, meta, floor:1.05}], closes:[{source:49,net:.01}] })
  assert.equal(r.intents.length, 1)
  assert.equal(r.tracked, 1)
  const fill = (fillId, qty, reduce) => ({ source:49, fillId, qty, reduce, price:100, fee:.01 })
  const a = processCycle({ time:50, fills:[fill('a',1,false),fill('b',.5,true)] })
  assert.equal(a.live.length,0)
  const b = processCycle({ time:51, fills:[fill('c',.5,true)], report:[meta] })
  assert.equal(b.live.length,1)
  assert.equal(b.tracked,0)
  assert.equal(b.reports[0].account.live.closed,1)
  assert.throws(() => processCycle({time:51}))
})

test('recovery pauses on admitted losses and needs a fresh stressed shadow window', () => {
  const g = new EndCheck(1.1)
  const add = x => g.settle(x, g.decide())
  for (let i=0; i<12; i++) add(.01)
  assert.ok(g.decide().recovery)
  for (let i=0; i<4; i++) add(-.002)
  assert.ok(!g.decide().recovery)
  for (let i=0; i<11; i++) add(.01)
  assert.ok(!g.decide().recovery)
  add(.01)
  assert.ok(g.decide().recovery)
})
