import test from 'node:test'
import assert from 'node:assert/strict'
import { grids, StageBook, replayStages } from './progression.mjs'
import { rangeProfiles } from './adaptive.mjs'

test('exact signed grids, one zero identity and two final windows', () => {
  assert.deepEqual(grids.map(g => new Set(g.map(p => p.id)).size), [390, 234, 234, 2])
  assert.deepEqual(grids[3].map(p => p.long), [12, 24])
  assert.deepEqual([...new Set(grids[0].map(p => p.short))], [0, 4, 8, 12, -4, -8])
  assert.equal(new Set(rangeProfiles.map(p => p.id)).size, 6)
})

const make = () => new StageBook([1.05, 1.08, 1.12, 1.12])
test('stacked positions settle once in close order with original volume and lineage', () => {
  const b = make()
  for (let i = 0; i < 10; i++) {
    b.open(i)
    b.close(i, .01)
  }
  assert.deepEqual(b.open(10, 2), [1, 1, 1, 0])
  assert.equal(b.open(10, 5), null)
  b.open(11, 3)
  const path = ['10/0/0', '0/0/0', '0/0/0']
  assert.deepEqual(b.inspect(path), { pending: [10, 11], history: [] })
  b.close(11, -.02)
  assert.equal(b.close(11, 9), false)
  b.close(10, .01)
  assert.deepEqual(b.inspect(path).history, [.02, -.06])
  assert.equal(b.report()[2].volume, 5)
  assert.equal(b.report()[2].settledPF, .02 / .06)
  assert.equal(make().inspect(path), null)
})

test('compressed histories agree with a disjoint independent reference, including opposite signs', () => {
  const b = make()
  const history = [], admitted = new Map()
  for (let i = 0; i < 78; i++) {
    const net = i % 4 === 3 || i % 7 === 0 ? -.01 : .012
    let expected = 0
    for (const p of grids[0]) {
      let offset = 0
      const ok = [p.last, p.short, p.long].every(n => {
        if (!n) return true
        const part = history.slice(offset, offset += Math.abs(n)).map(x => x * Math.sign(n))
        const g = part.reduce((s, x) => s + Math.max(x, 0), 0)
        const l = part.reduce((s, x) => s + Math.max(-x, 0), 0)
        return part.length === Math.abs(n) && g > l && g >= 1.05 * l
      })
      if (ok) {
        expected++
        admitted.set(p.id, [net, ...(admitted.get(p.id) ?? [])].slice(0, 42))
      }
    }
    assert.equal(b.open(i)[0], expected)
    b.close(i, net)
    history.unshift(net)
  }
  for (const p of grids[0]) assert.deepEqual(b.inspect([p.id])?.history, admitted.get(p.id))
  assert.equal(b.inspect().history.length, 68)
})

test('final gate uses strictly earlier closes, charges once and counts one order per source', () => {
  const tape = Array.from({ length: 24 }, (_, i) => [i, i, i === 23 ? -.02 : .01])
  const result = replayStages(tape, [0, 0, 24], .001, 1.05)
  assert.equal(result.selected.closes, 2)
  assert.equal(result.selected.gain, .01 - .001)
  assert.equal(result.selected.loss, .02 + .001)
  assert.ok(result.lanes[3].passed > 2)
  assert.equal(result.lanes[3].validationPF, Infinity)
  assert.throws(() => replayStages([[0, 2, 1], [1, 3, 1]], [0, 0, 4], 0, 1))
})
