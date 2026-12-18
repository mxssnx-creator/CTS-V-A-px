import test from 'node:test'
import assert from 'node:assert/strict'
import { trails, TrailBook, TrailSelector, TrailingStop, trailTrade } from './trailing.mjs'
import { createProcessor } from './pipeline.mjs'

const candle=(i,open,high,low,close)=>({timestamp:i*60000,open,high,low,close})
test('completed bars tighten only the following stop and adverse gaps use open on either side',()=>{
  for (const sign of [1,-1]) {
    const s=new TrailingStop(sign===1?'long':'short',100,.001,'tight')
    assert.equal(s.advance(candle(0,100,103,97,100+sign*2)),null)
    const stop=s.stop
    assert.ok(sign*(stop-100)>0)
    const gap=100-sign
    assert.equal(s.advance(candle(1,gap,103,97,100)),gap)
    assert.equal(s.advance(candle(2,100,100,100,100)),gap)
  }
  const s=new TrailingStop('long',100,.001,'short')
  s.advance(candle(0,100,102,100,102))
  const prior=s.stop
  s.advance(candle(1,102,102,101.9,101.9))
  assert.equal(s.stop,prior)
  assert.throws(()=>s.advance(candle(3,102,102,102,102)))
})

test('selector ignores future results, requires evidence and is independent by set',()=>{
  const a=new TrailSelector(),b=new TrailSelector()
  const results=Object.fromEntries(trails.map(p=>[p.name,p.name==='short'?.01:-.002]))
  for(let i=0;i<12;i++){
    assert.equal(a.choose(),'off')
    a.settle({...results,off:-.001})
  }
  assert.equal(a.choose(),'short')
  assert.equal(b.choose(),'off')
  assert.throws(()=>b.settle({off:0}))
})

test('all shadow stops match historical replay and never mark a fill as confirmed',()=>{
  const bars=[candle(0,100,102,99,102),candle(1,102,103,99,100)]
  const b=new TrailBook('long',100,.001,'short')
  assert.equal(b.advance(bars[0]).triggered,false)
  assert.equal(b.advance(bars[1]).triggered,true)
  const outcomes=b.results(-.011)
  for(const p of trails)assert.equal(outcomes[p.name],trailTrade(bars,[0,1,-.01],'long',.001,p.name)[2]-.001)
})

test('streamed candle updates produce source-specific stops, with live PF only on confirmed exits',()=>{
  const run=createProcessor({check:'reference',sizing:'relate',trailing:'tight'})
  const meta={lane:'a',set:'one',symbol:'X',side:'long',family:'signal',range:'Short',mode:'fixed'}
  for(let i=1;i<=48;i++)run({time:i,opens:[{source:i,meta,floor:1.05}],closes:[{source:i,net:.01}]})
  const trigger=run({time:60000,opens:[{source:49,meta,floor:1.05,entryPrice:100,cost:.001}]})
  assert.equal(trigger.intents.length,1)
  const first=run({time:120000,candles:[{source:49,bar:candle(1,100,102,99,102)}]})
  assert.equal(first.stops[0].triggered,false)
  const next=run({time:180000,candles:[{source:49,bar:candle(2,102,102,99,100)}],closes:[{source:49,net:-.01}],report:[meta]})
  assert.equal(next.stops[0].triggered,true)
  assert.equal(next.reports[0].account.live.closed,0)
  assert.ok(next.reports[0].account.executed.gain>0)
  assert.equal(next.tracked,1)
  assert.equal(run({time:180001,cancellations:[49]}).tracked,0)
})
