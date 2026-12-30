import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame } from '@open-monopoly/game-engine'
import { mode, opened, roll, setup } from './first-turn.ts'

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
    { id: 'B', status: 'active', cash: 75, position: 'home' },
    { id: 'A', status: 'active', cash: 75, position: 'home' },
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
  for (const startingCash of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    assertInvalid('startingCash', {
      preset: { ...preset, config: { ...preset.config, startingCash } },
    })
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
