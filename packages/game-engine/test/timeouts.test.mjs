import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { mode, rollInput, setup } from './first-turn.ts'

const rules = { ...mode, onTimeout: () => 'eliminate' }
const timers = { roll: 100, purchase: null, payment: null }
const preset = {
  config: { ...setup.preset.config, timers },
  editable: [{ key: 'timers', min: 10, max: 500 }],
}
const match = { ...setup, preset, playerIds: ['A', 'B', 'C'] }

function expiry({ decision }) {
  return { kind: 'expire', decisionId: decision.id, deadlineMs: decision.deadlineMs }
}

function reject(state, input, nowMs, code, suppliedMode = rules) {
  const before = globalThis.structuredClone({ state, input })
  assert.deepEqual(execute(suppliedMode, state, input, nowMs), { ok: false, error: { code } })
  assert.deepEqual({ state, input }, before)
}

test('timers require a duration or null for each decision and respect room bounds', () => {
  const invalid = { ok: false, error: { code: 'invalid-config', field: 'timers' } }
  for (const value of [
    100,
    [],
    {},
    { roll: 100 },
    { ...timers, unknown: 50 },
    { ...timers, bid: 0 },
    { ...timers, trade: undefined },
    ...[0, -1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '100', undefined].map(
      (payment) => ({ ...timers, payment })
    ),
  ]) {
    const config = { ...preset.config, timers: value }
    assert.deepEqual(createGame(rules, { ...match, preset: { config, editable: [] } }, 0), invalid)
    assert.deepEqual(createGame(rules, { ...match, overrides: { timers: value } }, 0), invalid)
  }
  for (const roll of [9, 501]) {
    const overrides = { timers: { ...timers, roll } }
    assert.deepEqual(createGame(rules, { ...match, overrides }, 0), invalid)
    for (const key of ['bid', 'trade']) {
      const custom = { timers: { ...timers, [key]: roll } }
      assert.deepEqual(createGame(rules, { ...match, overrides: custom }, 0), invalid)
    }
  }
  assert.deepEqual(createGame(rules, { ...setup, overrides: { timers } }, 0), {
    ok: false,
    error: { code: 'invalid-config', field: 'overrides' },
  })
  const editable = [{ key: 'timers', min: 0, max: 10 }]
  assert.deepEqual(createGame(rules, { ...match, preset: { ...preset, editable } }, 0), {
    ok: false,
    error: { code: 'invalid-config', field: 'preset' },
  })
})

test('only timed games need a mode timeout rule and the engine checks the outcome', () => {
  const wrongMode = { ok: false, error: { code: 'wrong-mode' } }
  assert.deepEqual(createGame(mode, match, 0), wrongMode)
  assert.deepEqual(createGame({ ...mode, onTimeout: true }, match, 0), wrongMode)
  const { state } = createGame(rules, match, 0)
  reject(state, expiry(state), 100, 'wrong-mode', mode)
  reject(state, expiry(state), 100, 'wrong-mode', { ...rules, version: rules.version + 1 })
  for (const outcome of ['decline', 'buy', null]) {
    reject(state, expiry(state), 100, 'wrong-mode', { ...rules, onTimeout: () => outcome })
  }
})

test('the opening deadline and future durations are independent of later input edits', () => {
  const input = globalThis.structuredClone(match)
  const fromPreset = createGame(rules, input, 1000)
  input.preset.config.timers.roll = 20
  assert.equal(fromPreset.state.config.timers.roll, 100)
  const overrides = { timers: { roll: 10, purchase: 500, payment: null } }
  const { state } = createGame(rules, { ...input, overrides }, 1000)
  overrides.timers.roll = 50
  assert.equal(state.decision.deadlineMs, 1010)
  assert.equal(state.config.timers.roll, 10)
  const restored = JSON.parse(JSON.stringify(state))
  for (const viewer of ['A', 'B', null]) {
    assert.equal(getPlayerView(rules, restored, viewer).decision.deadlineMs, 1010)
  }
  const action = rollInput(restored, rules)
  const rolled = execute(rules, restored, action, 1009)
  assert.deepEqual(rolled, execute(rules, state, action, 1009))
  assert.equal(rolled.state.decision.deadlineMs, 1019)
  assert.notEqual(rolled.state.decision.id, state.decision.id)
  assert.equal(rolled.state.decision.actorId, 'B')
})

test('only the timeout can resolve the decision at the exact deadline', () => {
  const calls = []
  const timed = {
    ...rules,
    onTimeout(type) {
      calls.push(type)
      return 'eliminate'
    },
  }
  const { state } = createGame(timed, match, 1000)
  const action = rollInput(state, timed)
  const signal = expiry(state)
  reject(state, signal, 1099, 'not-due', timed)
  reject(state, action, 1100, 'expired', timed)
  reject(state, action, 1101, 'expired', timed)
  reject(state, { ...signal, deadlineMs: 1099 }, 1100, 'stale-decision', timed)
  reject(state, { ...signal, decisionId: 'old' }, 1100, 'stale-decision', timed)
  reject(state, { ...signal, actorId: 'B' }, 1100, 'illegal-action', timed)
  reject(state, { ...action, action: { type: 'expire' } }, 1099, 'illegal-action', timed)
  assert.deepEqual(calls, [])

  const result = execute(timed, state, signal, 1100)
  assert.equal(result.ok, true)
  assert.equal(result.state.revision, 1)
  assert.equal(result.state.randomState, state.randomState)
  assert.equal(result.state.decision.actorId, 'B')
  assert.equal(result.state.decision.deadlineMs, 1200)
  reject(result.state, signal, 1200, 'stale-decision', timed)
  assert.deepEqual(calls, ['roll'])
})

test('a late signal follows the saved decision even when its revision has advanced', () => {
  const { state } = createGame(rules, match, 1000)
  const signal = expiry(state)
  const restored = JSON.parse(JSON.stringify({ ...state, revision: 7 }))
  const result = execute(rules, restored, signal, 5000)
  assert.equal(result.state.revision, 8)
  assert.equal(result.state.decisionSequence, state.decisionSequence + 1)
  assert.equal(result.state.decision.id, 'decision-2')
  assert.equal(result.state.decision.deadlineMs, 5100)
})

test('a disabled deadline never accepts a signal or blocks a player command', () => {
  for (const value of [null, { ...timers, roll: null }]) {
    const { state } = createGame(mode, { ...match, overrides: { timers: value } }, 0)
    assert.equal(state.decision.deadlineMs, null)
    reject(state, { ...expiry(state), deadlineMs: 100 }, 100, 'stale-decision', mode)
    const result = execute(mode, state, rollInput(state), Number.MAX_SAFE_INTEGER)
    assert.equal(result.ok, true)
    assert.equal(result.state.decision.deadlineMs, null)
  }
})

test('a saved deadline must be valid and agree with the timer configuration', () => {
  const { state } = createGame(rules, match, 0)
  const action = rollInput(state, rules)
  for (const deadlineMs of [null, undefined, -1, 99, 100.5, Infinity, '100']) {
    const restored = { ...state, decision: { ...state.decision, deadlineMs } }
    reject(restored, action, 1, 'invalid-state')
    assert.deepEqual(getPlayerView(rules, restored, 'A').legalActions, [])
  }
  const untimed = { ...state, config: { ...state.config, timers: null } }
  reject(untimed, expiry(state), 100, 'invalid-state')
})

test('invalid time or a deadline overflow rejects the complete transition', () => {
  const error = { ok: false, error: { code: 'invalid-config', field: 'nowMs' } }
  const lastStart = Number.MAX_SAFE_INTEGER - timers.roll
  assert.deepEqual(createGame(rules, match, lastStart + 1), error)
  const { state } = createGame(rules, match, lastStart)
  assert.equal(state.decision.deadlineMs, Number.MAX_SAFE_INTEGER)
  const before = globalThis.structuredClone(state)
  for (const time of [0.5, -1, NaN, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(execute(rules, state, expiry(state), time), error)
  }
  assert.deepEqual(execute(rules, state, rollInput(state, rules), lastStart + 1), error)
  assert.deepEqual(state, before)
})
