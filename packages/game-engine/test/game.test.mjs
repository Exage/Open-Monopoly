import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute } from '@open-monopoly/game-engine'
import { forcedRoll, mode, opened, roll, rolled, rollInput, setup } from './first-turn.ts'

test('the engine loads independently and exposes only its package root', async () => {
  await assert.doesNotReject(import('@open-monopoly/game-engine'))
  await assert.rejects(import('@open-monopoly/game-engine/package.json'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  })
})

test('a JSON round trip preserves the snapshot and the pending roll', () => {
  const restored = JSON.parse(JSON.stringify(opened.state))

  assert.deepEqual(restored, opened.state)
  assert.equal(restored.revision, roll.expectedRevision)
  assert.equal(restored.decision.id, roll.decisionId)
  assert.equal(restored.decision.actorId, roll.actorId)
  assert.equal(restored.decision.type, roll.action.type)
})

test('creation seats players at the configured start and offers the first seat a roll', () => {
  const config = {
    board: [
      { id: 'square', type: 'empty' },
      { id: 'home', type: 'start' },
    ],
    startingCash: 75,
  }
  const result = createGame(
    mode,
    { ...setup, playerIds: ['B', 'A'], seed: 0, preset: { config, editable: [] } },
    1000
  )

  assert.equal(result.ok, true)
  const { state, events } = result
  assert.equal(state.matchId, setup.matchId)
  assert.equal(state.modeId, mode.id)
  assert.equal(state.modeVersion, mode.version)
  assert.equal(state.status, 'playing')
  assert.equal(state.revision, 0)
  assert.equal(state.round, 1)
  assert.equal(state.randomState, 0)
  assert.deepEqual(state.config, config)
  assert.deepEqual(state.players, [
    { id: 'B', status: 'active', cash: 75, position: 'home', skipNextTurn: false },
    { id: 'A', status: 'active', cash: 75, position: 'home', skipNextTurn: false },
  ])
  assert.equal(state.turn.ownerId, 'B')
  assert.match(state.decision.id, /\S/)
  assert.equal(state.decision.type, 'roll')
  assert.equal(state.decision.actorId, 'B')
  assert.equal(state.decision.deadlineMs, null)
  assert.deepEqual(events, [{ type: 'turn-started', playerId: 'B', round: 1 }])
})

test('creation is deterministic and isolates the snapshot from later setup edits', () => {
  const input = JSON.parse(JSON.stringify(setup))
  const result = createGame(mode, input, 1000)
  assert.deepEqual(input, setup)
  assert.deepEqual(result, opened)
  assert.equal(result.state.randomState, setup.seed)

  input.playerIds.reverse()
  input.preset.config.startingCash = 0
  input.preset.config.board[0].id = 'changed'
  assert.deepEqual(result, opened)
})

test('creation requires a valid mode identity and rules version', () => {
  for (const invalid of [
    { ...mode, id: ' ' },
    { ...mode, version: 1.5 },
    { ...mode, rollDirection: 'direct' },
    { ...mode, onDouble: true },
    { ...mode, onDouble: null },
  ]) {
    assert.deepEqual(createGame(invalid, setup, 1000), { ok: false, error: { code: 'wrong-mode' } })
  }
})

function assertInvalid(field, changes, nowMs = 1000) {
  assert.deepEqual(createGame(mode, { ...setup, ...changes }, nowMs), {
    ok: false,
    error: { code: 'invalid-config', field },
  })
}

test('creation rejects invalid match settings without opening a game', () => {
  assertInvalid('matchId', { matchId: ' ' })
  for (const playerIds of [[], ['A'], ['A', 'A'], ['A', ' ']]) {
    assertInvalid('playerIds', { playerIds })
  }
  for (const seed of [-1, 0.5, 2 ** 32, NaN]) {
    assertInvalid('seed', { seed })
  }
  for (const nowMs of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    assertInvalid('nowMs', {}, nowMs)
  }
})

test('fixed presets require valid cash and a supported board with exactly one start', () => {
  const { preset } = setup
  assertInvalid('preset', { preset: { ...preset, editable: ['startingCash'] } })
  assertInvalid('overrides', { overrides: { startingCash: 200 } })
  for (const field of ['startingCash', 'lapIncome']) {
    for (const amount of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, '10', null]) {
      assertInvalid(field, {
        preset: { ...preset, config: { ...preset.config, [field]: amount } },
      })
    }
  }
  const [start, empty] = preset.config.board
  for (const board of [
    [],
    [empty],
    [start, { ...start, id: 'other' }],
    [start, { ...empty, id: start.id }],
    [start, { ...empty, type: 'unknown' }],
  ]) {
    assertInvalid('board', { preset: { ...preset, config: { ...preset.config, board } } })
  }
})

test('one roll moves only the actor and hands off in one revision', () => {
  const { state, events } = rolled
  assert.deepEqual(events, [
    { type: 'dice-rolled', playerId: 'A', dice: [1, 5] },
    {
      type: 'moved',
      playerId: 'A',
      direction: 'forward',
      from: 'start',
      passed: ['square', 'park', 'bridge', 'start', 'square'],
      to: 'park',
    },
    { type: 'turn-started', playerId: 'B', round: 1 },
  ])
  assert.equal(state.revision, 1)
  assert.equal(state.round, 1)
  assert.equal(state.randomState, 1013904284)
  assert.deepEqual(state.players, [
    { ...opened.state.players[0], position: 'park' },
    opened.state.players[1],
  ])
  assert.equal(state.turn.ownerId, 'B')
  assert.notEqual(state.decision.id, roll.decisionId)
  assert.equal(state.decision.type, 'roll')
  assert.equal(state.decision.actorId, 'B')
  assert.equal(state.decision.deadlineMs, null)

  const original = createGame(mode, setup, 1000)
  assert.deepEqual(opened, original)
  assert.deepEqual(execute(mode, original.state, roll, 2000), rolled)
  assert.deepEqual(original, opened)
})

test('interleaved matches resume from JSON and wrap to the first seat in round two', () => {
  const other = createGame(mode, { ...setup, matchId: 'match-2', seed: 0 }, 1000)
  const otherRoll = execute(mode, other.state, rollInput(other.state), 2000)
  const secondRoll = rollInput(rolled.state)
  const restored = JSON.parse(JSON.stringify(rolled.state))
  const result = execute(mode, restored, secondRoll, 3000)
  assert.equal(result.ok, true)
  assert.deepEqual(result.events[0].dice, [6, 6])
  assert.equal(result.state.revision, 2)
  assert.equal(result.state.round, 2)
  assert.equal(result.state.turn.ownerId, 'A')
  assert.equal(result.state.decision.actorId, 'A')
  assert.notEqual(result.state.decision.id, roll.decisionId)
  assert.notEqual(result.state.decision.id, secondRoll.decisionId)

  const otherResult = execute(mode, otherRoll.state, rollInput(otherRoll.state), 3000)
  assert.deepEqual(otherResult.events[0].dice, [5, 2])
  assert.deepEqual(execute(mode, rolled.state, secondRoll, 3000), result)
})

test('rejected commands leave the pending roll and dice sequence intact', () => {
  const { state } = opened
  for (const [error, input, rules = mode, nowMs = 2000] of [
    [{ code: 'wrong-mode' }, roll, { ...mode, id: 'other' }],
    [{ code: 'wrong-mode' }, roll, { ...mode, version: mode.version + 1 }],
    [{ code: 'stale-revision' }, { ...roll, expectedRevision: state.revision + 1 }],
    [{ code: 'stale-decision' }, { ...roll, decisionId: 'old' }],
    [{ code: 'wrong-actor' }, { ...roll, actorId: 'B' }],
    [{ code: 'wrong-actor' }, { ...roll, actorId: 'unknown' }],
    [{ code: 'illegal-action' }, { ...roll, kind: 'expire' }],
    [{ code: 'illegal-action' }, { ...roll, action: null }],
    [{ code: 'illegal-action' }, { ...roll, action: { type: 'unknown' } }],
    [{ code: 'illegal-action' }, { ...roll, action: forcedRoll }],
    [{ code: 'illegal-action' }, { ...roll, action: { type: 'roll', onDouble: 'bonus-roll' } }],
    [{ code: 'illegal-action' }, { ...roll, action: { type: 'roll', direction: 'backward' } }],
    [{ code: 'illegal-action' }, { ...roll, action: { type: 'roll', targetId: 'park' } }],
    [{ code: 'illegal-action' }, { ...roll, action: { type: 'roll', lapIncome: 999 } }],
    [{ code: 'invalid-config', field: 'nowMs' }, roll, mode, -1],
  ]) {
    const before = JSON.parse(JSON.stringify({ state, input }))
    assert.deepEqual(execute(rules, state, input, nowMs), { ok: false, error })
    assert.deepEqual({ state, input }, before)
  }
  assert.deepEqual(execute(mode, state, roll, 2000), rolled)
})

test('retrying a committed roll cannot advance the next turn', () => {
  const before = JSON.parse(JSON.stringify(rolled.state))
  assert.deepEqual(execute(mode, rolled.state, roll, 3000), {
    ok: false,
    error: { code: 'stale-revision' },
  })
  assert.deepEqual(rolled.state, before)
})

test('a roll requires an open decision and a usable snapshot', () => {
  const { state } = opened
  for (const [changes, code] of [
    [{ status: 'finished', decision: null }, 'finished'],
    [{ decision: null }, 'stale-decision'],
    [{ randomState: -1 }, 'invalid-state'],
    [{ revision: Number.MAX_SAFE_INTEGER }, 'invalid-state'],
    [{ round: 0 }, 'invalid-state'],
    [{ turn: { ...state.turn, consecutiveDoubles: -1 } }, 'invalid-state'],
    [{ decisionSequence: state.decisionSequence + 1 }, 'invalid-state'],
    [{ players: [state.players[0], { ...state.players[1], status: 'away' }] }, 'invalid-state'],
    [{ players: [state.players[0], { ...state.players[1], skipNextTurn: 1 }] }, 'invalid-state'],
    [{ players: [{ ...state.players[0], status: 'eliminated' }, state.players[1]] }, 'wrong-actor'],
    [
      { players: [{ ...state.players[0], position: 'missing' }, state.players[1]] },
      'invalid-state',
    ],
  ]) {
    const snapshot = { ...state, ...changes }
    const input = { ...roll, expectedRevision: snapshot.revision }
    assert.deepEqual(execute(mode, snapshot, input, 2000), { ok: false, error: { code } })
  }
})
