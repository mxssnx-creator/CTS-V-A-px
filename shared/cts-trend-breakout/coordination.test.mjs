import test from 'node:test'
import assert from 'node:assert/strict'
import { batch } from './batch.mjs'
import { replayStages } from './progression.mjs'
import { coordinate, dcaTrade, study } from './coordination.mjs'

const tape = Array.from({ length: 28 }, (_, i) => [i, i, i === 17 || i === 27 ? -.005 : .01])
test('batch reproduces incremental admissions, settled results and unique trades', () => {
  const args = [tape, [0, 15, 28], .001, 1.05]
  const slow = replayStages(...args), fast = batch(...args)
  assert.deepEqual(fast.selected, slow.selected)
  slow.lanes.forEach((lane, i) => {
    for (const k of ['passed', 'evaluated', 'closed', 'volume']) assert.equal(fast.lanes[i][k], lane[k])
    for (const k of ['validationGain', 'validationLoss', 'gain', 'loss'])
      assert.ok(Math.abs(fast.lanes[i][k] - lane[k]) < 1e-8)
  })
})
test('Edge consumes prior lifetime closes only and consistency needs both elapsed halves', () => {
  const args = [tape, [0, 0, 28], 0, 1.05]
  const b = batch(...args, { edge: { minSamples: 12, minPf: 1.1 } })
  assert.equal(b.lanes[0].filtered, 12 * 1590)
  const bad = tape.map(([i, j, v]) => [i, j, i < 13 ? -.02 : v])
  const split = batch(bad, args[1], 0, 1.05, { split: true })
  assert.equal(split.lanes[0].passed, 0)
  assert.ok(batch(bad, args[1], 0, 1.05).lanes[0].passed > 0)
  assert.throws(() => batch(...args, { edge: { minSamples: 0, minPf: 0 } }))
})
test('DCA captures two confirmed additions, respects stops and mirrors short prices', () => {
  for (const side of [1, -1]) {
    const bars = [0, 1.2, 2.2, 2.6].map((x, i, a) =>
      ({ open: 100 - side * x, close: 100 - side * a[Math.min(i + 1, 3)] }))
    const context = { bars, config: { side: side === 1 ? 'long' : 'short', tp: .01, sl: .03 } }
    const result = dcaTrade([0, 3, .01], .001, context)
    assert.equal(result.legs, 2)
    assert.equal(result.notional, 6)
    assert.ok(result.trade[2] > .01)
    bars[1].open = 100 - 4 * side
    assert.equal(dcaTrade([0, 1, -.03], .001, context).legs, 0)
  }
})
test('Axis, independent Block counts, loss-step sizing and drawdown use no future outcome', () => {
  const series = [.02, .02, .02, -.01, -.02].map((x, i) => [i, i, x])
  const books = coordinate(series, [0, 1, 2, 3, 4], 4, 0)
  assert.equal(books.axis.volume, .1)
  assert.equal(books.block1.volume, 1)
  assert.equal(books.block6.volume, 1.6)
  assert.ok(books.drawdown.dd < books.normal.dd)
  const alternating = Array.from({length: 26}, (_, i) => [i, i, i % 2 ? .01 : -.005])
  const related = coordinate(alternating, alternating.map(x => x[0]), 25, 0)
  assert.equal(related.relate.volume, 1.2)
  assert.equal(related.normal.volume, 1)
})
test('all fixed and DCA books remain separate and stage counts do not multiply execution volume', () => {
  const context = { config: { side: 'long', tp: .02, sl: .02 }, bars: tape.map(() => ({ open: 100 })) }
  const { results } = study(tape, [0, 0, 28], .001, 1.05, undefined, context)
  assert.equal(Object.keys(results).length, 8)
  const a = results['fixed/normal']
  assert.ok(a.lanes[3].passed > a.books.normal.closes)
  assert.equal(a.books.normal.volume, a.books.normal.closes)
  assert.deepEqual(results['dca/normal'], a)
})
