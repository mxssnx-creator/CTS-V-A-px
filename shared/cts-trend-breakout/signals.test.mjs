import test from 'node:test'
import assert from 'node:assert/strict'
import { observeMinute, directionFor, signalProfile, signalProfiles } from './signals.mjs'

const candle = i => ({ timestamp: i * 60_000, open: i + 99, high: i + 101, low: i + 98,
  close: i + 100, volume: 100 })

test('ranked profiles are unique and single and multi timeframes are independent', () => {
  const profiles = signalProfiles()
  assert.equal(new Set(profiles.map(profile => profile.id)).size, 648)
  const state = {}
  for (let i = 0; i < 54; i++) observeMinute(state, candle(i))
  assert.equal(directionFor(state, signalProfile('trend/10/1/plain')), 1)
  assert.equal(directionFor(state, signalProfile('trend/10/1+5/plain')), 0)
  for (let i = 54; i <= 59; i++) observeMinute(state, candle(i))
  assert.equal(directionFor(state, signalProfile('trend/10/1+5/plain')), 1)
  assert.equal(directionFor(state, signalProfile('trend/10/5/plain')), 1)
  observeMinute(state, candle(60))
  assert.equal(directionFor(state, signalProfile('trend/10/5/plain')), 0)
})

test('incomplete frames and repeated or gapped minutes cannot contribute or preserve old evidence', () => {
  const state = {}
  for (let i = 1; i < 10; i++) observeMinute(state, candle(i))
  assert.equal(state.frames[5].history.length, 1)
  observeMinute(state, candle(9))
  assert.equal(state.frames[5].history.length, 1)
  observeMinute(state, candle(11))
  assert.equal(state.frames[5].history.length, 0)
  assert.equal(directionFor(state, signalProfile('trend/10/1/plain')), 0)
})

test('directional filters preserve the base signal and compare aligned closed bars only', () => {
  const state = { lastTimestamp: 0, frames: { 1: { asOf: 60_000, metrics: { 10: {
    trend: -1, breakout: 0, preceding: 0.02, recent: -0.02, volume: 0.9,
    downRecovery: 0.8, upRecovery: 0.1, efficiency: 0.4, activity: 0.7, expansion: 1.1
  } } } } }
  assert.equal(directionFor(state, signalProfile('trend/10/1/direction-change')), -1)
  assert.equal(directionFor(state, signalProfile('trend/10/1/recent-return')), -1)
  assert.equal(directionFor(state, signalProfile('trend/10/1/drawdown-recovery')), 0)
  assert.equal(directionFor(state, signalProfile('trend/10/1/efficiency')), -1)
  assert.equal(directionFor(state, signalProfile('trend/10/1/efficiency-strict')), 0)
  assert.equal(directionFor(state, signalProfile('trend/10/1/recent-activity')), 0)
  assert.equal(directionFor(state, signalProfile('breakout/10/1/plain')), 0)
})
