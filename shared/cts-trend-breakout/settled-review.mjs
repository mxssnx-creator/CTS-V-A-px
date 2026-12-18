import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Evaluate each already frozen policy separately. This audit never edits the
// input cohort or chooses a different method in the middle of a test period.
export function review(periods, mode, { minCloses = 10, retention = .5, minPF = 1.05 } = {}) {
  if (!Array.isArray(periods) || periods.length < 2 || !['fixed', 'dca'].includes(mode) ||
      !Number.isInteger(minCloses) || minCloses < 1 || !(retention > 0 && retention <= 1) ||
      !Number.isFinite(minPF) || minPF < 1) throw Error('Invalid review settings')
  const cohorts = periods.flatMap(period => [11, 16].map(c => period[mode + '/' + c]))
  if (cohorts.some(x => !x?.['reference/unit'])) throw Error('Missing scenario')
  const keys = new Set(cohorts.flatMap(x => Object.keys(x)))
  const out = []
  for (const key of keys) {
    const reasons = new Set()
    let worstPF = Infinity, total = 0, worstDD = 0
    for (const books of cohorts) {
      const row = books[key], ref = books['reference/unit']
      if (!row || !Number.isSafeInteger(row.orders) || row.orders < minCloses ||
          !Number.isFinite(row.gain) || !Number.isFinite(row.loss) ||
          row.gain < 0 || row.loss <= 0 || !Number.isFinite(row.dd) || row.dd < 0 ||
          !(ref.orders > 0) || !Number.isFinite(ref.dd)) {
        reasons.add('insufficient')
        continue
      }
      const pf = row.gain / row.loss
      if (!(pf > 1 && pf >= minPF) || !Number.isFinite(pf)) reasons.add('floor')
      if (row.orders < retention * ref.orders) reasons.add('retention')
      if (row.dd > ref.dd + 1e-12) reasons.add('drawdown')
      if (ref.loss > 0 && pf < ref.gain / ref.loss) reasons.add('below reference')
      worstPF = Math.min(worstPF, pf)
      total += row.orders
      worstDD = Math.max(worstDD, row.dd)
    }
    const incomplete = reasons.has('insufficient')
    out.push({ key, passed: reasons.size === 0, reasons: [...reasons],
      worstPF: incomplete ? null : worstPF, scenarioOrders: incomplete ? null : total,
      worstDD: incomplete ? null : worstDD })
  }
  return out.sort((a, b) => Number(b.passed) - Number(a.passed) ||
    (b.worstPF ?? -1) - (a.worstPF ?? -1) || (b.scenarioOrders ?? 0) - (a.scenarioOrders ?? 0))
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const periods = process.argv.slice(2).map(path => JSON.parse(readFileSync(path)))
  console.log(JSON.stringify({ fixed: review(periods, 'fixed'), dca: review(periods, 'dca') }))
}
