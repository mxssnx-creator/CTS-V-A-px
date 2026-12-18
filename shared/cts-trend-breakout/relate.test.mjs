import test from 'node:test'
import assert from 'node:assert/strict'
import { initialRelate, multiplier, settleRelate, chooseRelate, accumulateLane, relatePlans } from './relate.mjs'
import { StageBook } from './progression.mjs'
import { ExecutionPipeline } from './execution.mjs'
import { qualify, compareSet, summarize } from './relate-study.mjs'
import { transfers } from './transfer.mjs'

test('skip, delay, bounded sizing and step reset depend on actual prior losses',()=>{
  assert.equal(relatePlans.length,65)
  for(const active of [true,false]){
    const p={ratio:.2,skip:2,active}
    assert.deepEqual([0,1,2,3,4,50].map(n=>multiplier(p,n)),[active?0:1,active?0:1,1,1.2,1.4,2])
  }
  let state=initialRelate
  for(const x of [-1,0,-1]) state=settleRelate(state,state.losses,x)
  assert.equal(state.losses,2)
  assert.equal(settleRelate(state,2,1).losses,0)
  assert.throws(()=>settleRelate(state,2,Infinity))
  const h=[-2,-1,-2,-1,4,-2,0,-2,-1,-1,-1,-1,-1,4,-2,0,-1,4,-1,1]
  let step=0
  const rows=h.map(net=>{const row={step,net};step=net>0?0:step+Number(net<0);return row})
  assert.deepEqual(chooseRelate(rows),{ratio:.2,skip:1,active:true})
})

test('fixed loss-cycle choice and offline allocation agree before each outcome',()=>{
  const values=Array.from({length:88},(_,i)=>[-1,3,2][i%3])
  const adds=values.map(()=>0)
  accumulateLane(values.map((_,i)=>i),1,values,adds)
  let state=initialRelate
  for(const [i,x] of values.entries()){
    assert.equal(1+adds[i],multiplier(state.plan,state.losses))
    const next=settleRelate(state,state.losses,x)
    if(x<0)assert.equal(next.plan,state.plan)
    state=next
  }
  assert.ok(adds.some(v=>v>0))
  assert.equal(state.history.length,36)
})

test('overlapping entries preserve entry steps across asynchronous closes in each final window',()=>{
  const b=new StageBook([1,1,1,1],null,{relate:true})
  const path=['10/0/0','0/0/0','0/0/0']
  for(let i=0;i<36;i++){b.open(i);b.close(i,1)}
  b.open(36); b.open(37)
  const a=[...path,'12/0/0'],c=[...path,'24/0/0']
  assert.deepEqual(b.inspect(a).pending,[36,37])
  assert.equal(b.inspect(a).history.length,14)
  assert.equal(b.inspect(c).history.length,2)
  b.close(37,-1);b.close(36,-1)
  assert.equal(b.inspect(a).losses,2)
  assert.deepEqual(b.inspect(c).history.slice(-2).map(x=>x.step),[0,0])
  assert.equal(b.close(37,4),false)
})

test('streamed full path sizes match weighted batch and do not leak to a sibling lane',()=>{
  const cfg=transfers[52]
  const meta={set:'52',lane:'a',family:cfg.type,side:cfg.side,range:cfg.range,mode:'fixed',symbol:'IMX-USDT'}
  const engine=new ExecutionPipeline({check:'reference',sizing:'relate'})
  const tape=Array.from({length:66},(_,i)=>[i,i,i>=48&&i%3===0?-.001:.004])
  const bars=tape.map((_,i)=>({timestamp:i*60000,open:100,low:100,high:100,close:100}))
  const result=compareSet(qualify({id:52,symbol:meta.symbol,tape,floor:1.05,cost:0}),bars,0)
  const expected=new Map(result.rows.map(r=>[r.entry,r.results.relate[2]]))
  let raised=0
  for(const [i,,net] of tape){
    const r=engine.open(meta,1.05)
    assert.equal(!!r.counts[3],expected.has(i))
    if (expected.has(i)) assert.ok(Math.abs(expected.get(i)-r.relateFactor)<1e-10)
    if(r.intent){if(r.intent.volume>1)raised++;engine.cancelUnfilled(r.id)}
    engine.settleBatch([{id:r.id,net}])
  }
  assert.ok(raised>0)
  assert.equal(engine.report({...meta,lane:'b'}).stages,null)
  const books=summarize([result,result]).books
  assert.equal(books.off.orders,expected.size)
  assert.equal(books.off.volume,expected.size)
  assert.ok(books.relate.volume>books.off.volume)
})

import { ExecutionMirror } from './execution.mjs'
test('direct Relate mirrors learn per lane and ignore duplicate closes',()=>{
  const mirror=new ExecutionMirror({check:'reference',sizing:'relate'})
  const meta={lane:'x',symbol:'S',set:'one',range:'Short',mode:'fixed',family:'a',side:'long'}
  for(let id=1;id<=13;id++){
    mirror.admit({id,meta,validated:true,volume:1,floor:1.05})
    const row={id,net:id%3===1?-.001:.003}
    assert.equal(mirror.settleBatch([row,row]),1)
    mirror.cancelUnfilled(id)
  }
  assert.ok(mirror.admit({id:14,meta,validated:true,volume:1,floor:1.05}).volume>1)
  assert.equal(mirror.admit({id:15,meta:{...meta,lane:'y'},validated:true,volume:1,floor:1.05}).volume,1)
})
