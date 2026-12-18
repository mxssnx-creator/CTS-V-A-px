import test from 'node:test'
import assert from 'node:assert/strict'
import { SettledPolicy, priorContext, methods } from './settled.mjs'
import { ExecutionMirror } from './execution.mjs'

test('settled outcomes are isolated by instance and only count once', () => {
  const a = new SettledPolicy(), b = new SettledPolicy()
  for (let i=0; i<12; i++) {
    const d = a.decide()
    assert.equal(b.settle(d,.01), false)
    assert.equal(a.settle(d,.01), true)
    assert.equal(a.settle(d,.01), false)
  }
  assert.equal(a.decide().trimmed,1)
  assert.equal(a.decide().adaptive,1)
  assert.equal(b.decide().trimmed,0)
  assert.equal(b.decide().adaptive,0)
  assert.deepEqual(Object.keys(a.decide()).sort(),[...methods].sort())
})
test('trimmed PF rejects a one-hit winner and repeated rejections can requalify', () => {
  const a = new SettledPolicy()
  for (let i=0; i<12; i++) a.settle(a.decide(),i === 11 ? .2 : -.01)
  assert.equal(a.decide().trimmed,0)
  for (let i=0; i<24; i++) a.settle(a.decide(),.002)
  assert.equal(a.decide().trimmed,1)
  assert.throws(() => a.settle(a.decide(),NaN))
})
test('price context cannot see entry prices or later candles and gaps fail closed', () => {
  const bars = Array.from({length: 35}, (_,i)=>({timestamp: i*60000,close: 10+i}))
  const long = priorContext(bars,31,1)
  assert.equal(long.slope, -priorContext(bars,31,-1).slope)
  bars[31].close = 1
  assert.deepEqual(priorContext(bars,31,1),long)
  bars[20].timestamp++
  assert.equal(priorContext(bars,31,1),null)
  assert.equal(new SettledPolicy().decide(null).active,0)
})
test('in-flight decisions freeze the factor and rejected shadow closes train later checks', () => {
  const engine = new ExecutionMirror({ check: 'reference', sizing:'unit', settled:'persistent' })
  const meta = { set:'7', symbol:'A', side:'short', mode:'fixed', family:'rsi', range:'Short' }
  const enter = (id, m=meta) => engine.admit({id,meta:m,floor:1.05,volume:2,validated:true})
  for (let i=1;i<=12;i++) {
    assert.equal(enter(i),null)
    engine.settleBatch([{id:i,net:.01}])
  }
  const intent = enter(13)
  assert.equal(intent.volume,2)
  assert.equal(enter(14,{...meta,set:'8'}),null)
  engine.settleBatch([{id:13,net:-.3}])
  assert.equal(enter(15),null)
  assert.equal(engine.report().executed.loss,.6)
  assert.equal(engine.report().live.pf,null)
})

import { review } from './settled-review.mjs'
test('a single weak or missing later period prevents promotion even after a strong day', () => {
  const a = { orders:50, gain:2, loss:1, dd:.1 }
  const b = { orders:30, gain:3, loss:1, dd:.07 }
  const period = { 'fixed/11':{'reference/unit':a, trial:b}, 'fixed/16':{'reference/unit':a, trial:b} }
  const bad = { ...period, 'fixed/16':{'reference/unit':a,trial:{...b,gain:.5}} }
  const missing = { ...period, 'fixed/11':{'reference/unit':a} }
  const pass = x => review([period,x],'fixed').find(v => v.key==='trial').passed
  assert.ok(pass(period))
  assert.ok(!pass(bad))
  assert.ok(!pass(missing))
  assert.throws(() => review([period,{}],'fixed'))
})
