import test from 'node:test'
import assert from 'node:assert/strict'
import { transfers, tapeFor, runTransfers } from './transfer.mjs'

const bars = Array.from({ length: 720 }, (_, i) => {
  const close = 100 + Math.sin(i / 5) + i * .01
  return { timestamp: i * 60000, close, high: close + .1, low: close - .1, open: close, volume: 100 }
})
test('all main-branch candidate signals are causal and direction bounded', () => {
  assert.equal(transfers.length, 89)
  for (const p of transfers) {
    const tape = tapeFor(bars, p)
    assert.ok(tape.every(n => [-1, 0, 1].includes(n)))
    assert.deepEqual(tape.slice(0, 500), tapeFor(bars.slice(0, 500), p))
    assert.ok(['long', 'short'].includes(p.side))
    assert.ok(p.hold > 0 && (p.tp > 0 && p.sl > 0 || p.atr > 0 && p.ratio > 0))
  }
  assert.throws(() => runTransfers(bars, 'ABC-USDT'))
})
