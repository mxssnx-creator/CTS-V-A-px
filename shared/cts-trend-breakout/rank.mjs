import { realpathSync } from "node:fs"
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { checks } from './execution.mjs'

// Train once on a completed calibration fold. Score both costs using the
// smaller of the two PF improvements, adjusted for retention and drawdown.
export function rank(data, mode) {
  const ranked = []
  for (const check of checks.slice(1)) {
    const scores = []
    for (const cost of [11, 16]) {
      const books = data[mode + '/' + cost]
      const b = books[check + '/unit'], ref = books['reference/unit']
      if (!ref.orders || b.orders < 20 || b.orders < .30 * ref.orders ||
          !Number.isFinite(b.pf) || b.pf <= 1 || b.net <= 0) continue
      scores.push(Math.log(b.pf) * Math.sqrt(b.orders / ref.orders) / (1 + b.dd / Math.max(.001, ref.dd)))
    }
    if (scores.length === 2) ranked.push({ check, score: Math.min(...scores) })
  }
  return ranked.sort((a, b) => b.score - a.score)
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const day = JSON.parse(readFileSync(process.argv[2]))
  console.log(JSON.stringify({ fixed: rank(day, 'fixed'), dca: rank(day, 'dca') }, null, 2))
}
