import test from 'node:test'
import assert from 'node:assert/strict'
import { ExecutionPipeline, Relations } from './execution.mjs'
import { iterateTransfers } from './transfer.mjs'
import { dcaTrade } from './coordination.mjs'
import { batch } from './batch.mjs'

const meta = {set:'x',symbol:'X',side:'long',mode:'fixed',family:'rsi',range:'Short'}
test('all supplied profiles include both fee scenarios beyond the original 72 hours',()=>{
  const bars=Array.from({length:4500},(_,i)=>({timestamp:i*60000,open:100,high:101,low:99,close:100,volume:1}))
  const profiles=Array.from({length:501},()=>({side:'long',type:'bollinger',period:20,range:'Short',tp:.01,sl:.01,hold:3}))
  let n=0
  for (const row of iterateTransfers(bars,'X',(t,fold)=>({end:fold[2]}),profiles)) {
    assert.equal(row.id,Math.floor(n/2))
    assert.equal(row.end,4500)
    n++
  }
  assert.equal(n,1002)
})
test('reserved sizing retains entries without exceeding unit size even through drawdown',()=>{
  const r=new Relations()
  for(let i=0;i<60;i++){
    const snapshots=r.decide(meta)
    for(const {factors} of snapshots)for(const k of ['axisReserve','balanced','dcaReserve',...Array.from({length:6},(_,j)=>'blockReserve'+(j+1))])
      assert.ok(factors[k]>0 && factors[k]<=1)
    r.settle([{snapshots,net:i%3===0?-.03:.002}])
  }
})
test('full intent coverage, cancellations and actual confirmed fills reconcile with progressive floors',()=>{
  const floorSteps=[0,.02,.04,.06], edge={minSamples:12,minPf:1.1}
  const engine=new ExecutionPipeline({check:'reference',sizing:'balanced',floorSteps},edge)
  const tape=Array.from({length:56},(_,i)=>[i,i,i%10===7?-.003:.002])
  const expected=batch(tape,[0,0,56],0,1.05,{floorSteps,edge,trace:true})
  const actual=[]
  for(const [i,,net] of tape){
    const {id,intent,counts}=engine.open(meta,1.05)
    assert.equal(Boolean(intent),counts[3]>0)
    if(intent){
      actual.push(i)
      if(actual.length===1)engine.cancelUnfilled(id)
      else {
        engine.venueFill(id,{fillId:'in',price:100,fee:0,qty:1})
        engine.venueFill(id,{fillId:'out',price:99,fee:0,qty:1,reduce:true})
      }
    }
    engine.settleBatch([{id,net}])
  }
  assert.deepEqual(actual,expected.indices)
  assert.ok(actual.length>1)
  const {flow,account}=engine.report(meta)
  assert.deepEqual(flow,{validated:actual.length,intents:actual.length,rejected:0,cancelled:1,confirmed:actual.length-1,outstanding:0})
  assert.equal(account.live.pf,0)
  assert.equal(account.executed.closed,actual.length)
  assert.throws(()=>new ExecutionPipeline({check:'reference',floorSteps:[0,.1,.02,.03]}))
})
test('DCA rebound waits for a completed recovery and respects both directions and the stop',()=>{
  for (const side of [1,-1]){
    const config={side:side===1?'long':'short',tp:.04,sl:.03}
    const bars=[0,2.4,1.8,1.7].map((x,i,a)=>({open:100-side*x,close:100-side*a[Math.min(i+1,3)]}))
    const run=()=>dcaTrade([0,3,-.03],.001,{bars,config,dcaMode:'rebound'})
    assert.equal(run().legs,1)
    assert.equal(run().notional,1.5)
    bars[2].open=bars[3].open=100-side*4
    assert.equal(run().legs,0)
  }
})

import { writeTransfers, runTransfers } from './transfer.mjs'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('streamed file matches the in-memory grid and preserves the previous result on failure',()=>{
  const dir=mkdtempSync(join(tmpdir(),'cts-grid-'))
  try {
    const bars=Array.from({length:4320},(_,i)=>({timestamp:i*60000,open:100,high:101,low:99,close:100,volume:1}))
    const file=join(dir,'results.json')
    writeFileSync(join(dir,'X-USDT.json'),JSON.stringify(bars))
    const evaluate=t=>({count:t.length})
    writeTransfers(dir,file,evaluate)
    const expected=runTransfers(bars,'X-USDT',evaluate)
    assert.ok(expected.length>0)
    assert.deepEqual(JSON.parse(readFileSync(file)),expected)
    writeFileSync(join(dir,'Z-USDT.json'),'[]')
    assert.throws(()=>writeTransfers(dir,file,evaluate))
    assert.deepEqual(JSON.parse(readFileSync(file)),expected)
  } finally { rmSync(dir,{recursive:true,force:true}) }
})

test('interleaved config sets and lanes match independent books on each stage',()=>{
  for(const pause of [false,true]){
    const engine = new ExecutionPipeline({check:'reference',pause},null)
    const sets = [meta,{...meta,set:'y'},{...meta,lane:'other'}]
    const tapes = sets.map((_,k)=>Array.from({length:31},(_,i)=>[i,i,(i+k)%7===0?-1:2]))
    for(let i=0;i<31;i++){
      const closes=sets.map((m,k)=>({id:engine.open(m,1).id,net:tapes[k][i][2]}))
      engine.settleBatch(closes.reverse())
    }
    sets.forEach((m,k)=>{
      const expected=batch(tapes[k],[0,0,31],0,1,{pause,trace:true})
      engine.report(m).stages.forEach((s,j)=>{
        for(const field of ['passed','closed','evaluated','validationGain','validationLoss','gain','loss'])
          assert.equal(s[field],expected.lanes[j][field])
      })
    })
  }
})
