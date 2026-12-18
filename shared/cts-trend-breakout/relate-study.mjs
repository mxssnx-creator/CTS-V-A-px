import { accumulateLane } from './relate.mjs'
import { trails, trailTrade, TrailSelector } from './trailing.mjs'
import { batch } from './batch.mjs'
import { policies } from './coordination.mjs'
import { iterateTransfers, transfers } from './transfer.mjs'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Membership is computed on the original signal tape. The exit and sizing
// overlays never create more entry opportunities by releasing a trade early.
export function qualify({tape, floor, cost, ...meta}) {
  const weights = tape.map(()=>0), paths = new Map()
  batch(tape,[0,0,Infinity],cost,floor,{...policies.edge,trace:true,onLane:(ids,w)=>{
    for (const i of ids) weights[i] += w
    if (ids.length <= 12) return
    const key = ids.join(',')
    paths.set(key,(paths.get(key) ?? 0)+w)
  }})
  return {...meta,tape,floor,cost,weights,paths}
}

export function compareSet({ tape, weights, paths, symbol, id, cost }, bars, from) {
  const {side} = transfers[id], selector = new TrailSelector()
  const rows = [], fixed = [], adaptive = []
  const a = new Float64Array(tape.length), b = new Float64Array(tape.length)
  const choices = {}
  function audit(i,plan,step,size,w) {
    if (tape[i][0] < from) return
    const key = [plan.ratio,plan.skip,plan.active?'skip':'delay'].join('/')
    choices[key] = (choices[key] ?? 0) + w
  }
  for (const [i,trade] of tape.entries()) {
    if (!weights[i]) continue
    const exits = {off:trade}, option = selector.choose()
    for (const {name} of trails) exits[name] = trailTrade(bars,trade,side,cost,name)
    const net = Object.fromEntries(Object.entries(exits).map(([k,t])=>[k,t[2]-cost]))
    fixed[i] = net.off
    adaptive[i] = net[option]
    selector.settle(net)
    if (trade[0] >= from) rows.push({i,entry:trade[0],symbol,side,option,exits})
  }
  const same = fixed.every((v,i)=>v===adaptive[i])
  for (const [key,w] of paths) {
    const ids = key.split(',').map(Number)
    if (tape[ids.at(-1)][0] < from) continue
    accumulateLane(ids,w,fixed,a,audit)
    if (!same) accumulateLane(ids,w,adaptive,b)
  }
  for (const row of rows) {
    const {i,exits,option} = row
    const factor = x => Math.min(2,Math.max(0,1 + x[i]/weights[i]))
    row.results = {}
    for (const [name,t] of Object.entries(exits)) row.results[name] = [t[1],t[2]-cost,1]
    row.results.relate = [exits.off[1],fixed[i],factor(a)]
    row.results.trailing = [exits[option][1],adaptive[i],1]
    row.results.combined = [exits[option][1],adaptive[i],factor(same?a:b)]
    delete row.exits
  }
  return {rows,choices}
}

export function summarize(sets) {
  const groups = new Map(), books = {}, choices = {}
  for (const set of sets) {
    for (const [k,v] of Object.entries(set.choices)) choices[k] = (choices[k] ?? 0)+v
    for (const row of set.rows) {
      const k = [row.symbol,row.side,row.entry].join('/')
      if (!groups.has(k)) groups.set(k,[])
      groups.get(k).push(row)
    }
  }
  for (const group of groups.values()) {
    const counted = new Set()
    for (const row of group) for (const [name,[exit,net,size]] of Object.entries(row.results)) {
      const r = books[name] ??= {orders:0,volume:0,raised:0,reduced:0,records:0,gain:0,loss:0,changes:new Map()}
      if (size > 0 && !counted.has(name)) { r.orders++; counted.add(name) }
      r.records++
      if (size > 1+1e-12) r.raised++
      if (size < 1-1e-12) r.reduced++
      r.volume += size/group.length
      const cash = net*size/group.length
      r.gain += Math.max(0,cash)
      r.loss += Math.max(0,-cash)
      r.changes.set(exit,(r.changes.get(exit) ?? 0)+cash)
    }
  }
  for (const r of Object.values(books)) {
    let peak = 0
    r.net = r.dd = 0
    for (const [,cash] of [...r.changes].sort((a,b)=>a[0]-b[0])) {
      r.net += cash
      peak = Math.max(peak,r.net)
      r.dd = Math.max(r.dd,peak-r.net)
    }
    delete r.changes
    r.pf = r.loss ? r.gain/r.loss : r.gain ? 'Infinity' : null
  }
  return {books,choices}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , dir, start = '2880'] = process.argv
  const sets = new Map()
  for (const file of readdirSync(dir).filter(x=>x.endsWith('-USDT.json')).sort()) {
    const bars = JSON.parse(readFileSync(join(dir,file)))
    for (const row of iterateTransfers(bars,file.slice(0,-5),(tape,fold,cost,floor)=>({tape,floor}))) {
      if (!sets.has(row.cost)) sets.set(row.cost,[])
      if (row.tape.length <= policies.edge.edge.minSamples*4) continue
      sets.get(row.cost).push(compareSet(qualify(row),bars,Number(start)))
    }
  }
  console.log(JSON.stringify(Object.fromEntries([...sets].map(([cost,a])=>[cost,summarize(a)]))))
}
