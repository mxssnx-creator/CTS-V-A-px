import test from 'node:test'
import assert from 'node:assert/strict'
import { grids, StageBook, replayStages } from './progression.mjs'
import { rangeProfiles } from './adaptive.mjs'

test('exact signed grids, one zero identity and two final windows', () => {
  assert.deepEqual(grids.map(g => new Set(g.map(p => p.id)).size), [1590, 954, 954, 2])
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
  const blocked = new Map(), armed = new Map()
  const history = [], admitted = new Map()
  for (let i = 0; i < 78; i++) {
    const net = i % 4 === 3 || i % 7 === 0 ? -.01 : .012
    let expected = 0
    for (const p of grids[0]) {
      let offset = 0
      const ok = [p.last, p.short, p.long].every(n => {
        if (!n) return true
        const part = history.slice(offset, offset += Math.abs(n)).map(x => x * Math.sign(n))
        if (p.type === 'Pause' && offset === Math.abs(p.last) && n === p.last)
          return part.length === Math.abs(n)
        const g = part.reduce((s, x) => s + Math.max(x, 0), 0)
        const l = part.reduce((s, x) => s + Math.max(-x, 0), 0)
        return part.length === Math.abs(n) && g > l && g >= 1.05 * l
      })
      if (ok) {
        if (p.type === 'Pause') {
          const sign = Math.sign(p.last)
          let run = 0
          while (history[run] * sign > 0) run++
          if (run >= Math.abs(p.last) && armed.get(p.id) !== i-run) {
            armed.set(p.id,i-run)
            if (!blocked.get(p.id)) blocked.set(p.id,p.pause)
          }
          if (blocked.get(p.id)) {
            blocked.set(p.id,blocked.get(p.id)-1)
            continue
          }
        }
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

import { matchGrid, originalGrids } from './progression.mjs'
import { batch } from './batch.mjs'

test('Pause covers every signed length and every long/short pair exactly once outside Final', () => {
  for (const [depth, group] of grids.entries()) {
    const ids = group.filter(x => x.type === 'Pause').map(x => x.id)
    if (depth === 3) { assert.deepEqual(ids, []); continue }
    const pairs = originalGrids[depth].filter(x => x.last === 0)
    assert.deepEqual(ids, pairs.flatMap(p => [1,2,3,4,-1,-2,-3,-4].flatMap(n =>
      ['', '/2','/3','/4','/5'].map(suffix => 'Pause/' + [p.long,p.short,n].join('/') + suffix))))
  }
})

test('Pause veto uses only the newest streak, reserves its window and never reverses settlement', () => {
  function accepted(values) {
    const out = new Map()
    matchGrid(grids[0], values.length, i => values[i], 1.05, (p,g,l) => out.set(p.id,[g,l]))
    return out
  }
  for (const sign of [-1, 1]) for (let n = 1; n <= 4; n++) {
    const id = 'Pause/10/-4/' + sign * n
    const a = [...Array(n).fill(sign * 100), ...Array(4).fill(-1), ...Array(10).fill(2)]
    assert.equal(accepted(a).has(id), false)
    a[0] = 0
    assert.deepEqual(accepted(a).get(id), [24,0])
    assert.equal(accepted(a.slice(0,-1)).has(id), false)
    a[n] = 10
    assert.equal(accepted(a).has(id), false)
  }
})

test('parent closes resume an idle Pause path without copying an open sibling', () => {
  const b = make(), path = ['Pause/10/0/-1']
  for (let i=0;i<11;i++) { b.open(i); b.close(i,1) }
  b.open(11,2); b.open(12)
  b.close(12,-1)
  b.open(13)
  assert.deepEqual(b.inspect(path), { pending:[11],history:[-1] })
  assert.deepEqual(b.inspect(['Pause/10/0/1']).pending,[13])
  b.close(13,1)
  b.open(14)
  assert.deepEqual(b.inspect(path), { pending:[11,14],history:[-1] })
  assert.equal(b.close(12,1),false)
  b.close(11,2)
  assert.deepEqual(b.inspect(path), { pending:[14],history:[4,-1] })
})

test('legacy execution admissions survive and exact stage weights match batch with Pause on and off', () => {
  const tape = Array.from({length:36},(_,i)=>[i,i,i%5===3 ? -1 : 2])
  let previous = []
  for (const pause of [false,true]) {
    const book = new StageBook([1,1,1,1], null, {pause})
    const expected = batch(tape,[0,0,36],0,1,{trace:true,pause})
    const indices = []
    for (const [id,,v] of tape) {
      if (book.open(id)[3]) indices.push(id)
      book.close(id,v)
    }
    assert.deepEqual(indices,expected.indices)
    assert.equal(indices.length,expected.selected.closes)
    for (const id of previous) assert.ok(indices.includes(id))
    previous = indices
    book.report().forEach((row,i)=>{
      for (const k of ['passed','evaluated','validationGain','validationLoss','gain','loss'])
        assert.equal(row[k],expected.lanes[i][k])
    })
  }
})

test('one continuous run pauses exactly 1–5 eligible opens including stacked orders at each stage',()=>{
  for (const sign of [1,-1]) {
    const b = make()
    for(let i=0;i<11;i++){ b.open(i); b.close(i,i===10 ? sign : 2) }
    for(let i=1;i<=6;i++){
      b.open(10+i)
      assert.equal(b.open(10+i),null)
      for(let d=1;d<=5;d++){
        const key='Pause/10/0/'+sign+(d===1?'':'/'+d)
        assert.deepEqual(b.inspect([key])?.pending ?? [],Array.from({length:Math.max(0,i-d)},(_,k)=>11+d+k))
      }
    }
  }
  const b=make()
  for(let i=0;i<20;i++){b.open(i);b.close(i,1)}
  for(const path of [['10/0/0'],['10/0/0','0/0/0']]) {
    for(let d=1;d<=5;d++){
      const key='Pause/0/0/1'+(d===1?'':'/'+d)
      assert.equal(b.inspect([...path,key]).history.length,9-d)
    }
  }
})

test('interrupted runs rearm independently and invalid windows consume no pause slots',()=>{
  const b=make(), path=['Pause/10/0/1/3']
  for(let i=0;i<11;i++){b.open(i);b.close(i,1)}
  b.open(11);b.close(11,-100)
  b.open(12);b.close(12,0)
  for(let i=13;i<=22;i++){b.open(i);b.close(i,0)}
  assert.equal(b.inspect(path),null)
  for(let i=23;i<34;i++){b.open(i);b.close(i,1)}
  // Newly qualified after the gap. A new run cannot extend an existing timer.
  assert.ok(b.inspect(path).history.length>0)
  b.open(34);b.close(34,0)
  b.open(35);b.close(35,1)
  for(let i=36;i<=39;i++) b.open(i)
  assert.deepEqual(b.inspect(path).pending,[39])
})
