import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { classicMode, classicPreset } from '@open-monopoly/game-modes'

const setup = { matchId: 'classic-1', playerIds: ['A', 'B'], seed: 42, preset: classicPreset }

test('only A can take the first roll, then the turn passes to B', () => {
  const opened = createGame(classicMode, setup, 1000)
  assert.equal(opened.ok, true)
  assert.equal(opened.state.modeId, 'classic')
  assert.equal(opened.state.modeVersion, 1)
  const view = getPlayerView(classicMode, opened.state, 'A')
  assert.deepEqual(view.legalActions, [{ type: 'roll' }])
  assert.deepEqual(getPlayerView(classicMode, opened.state, 'B').legalActions, [])
  const input = {
    kind: 'player',
    actorId: 'A',
    expectedRevision: view.revision,
    decisionId: view.decision.id,
    action: view.legalActions[0],
  }

  const saved = JSON.stringify(opened.state)
  const rejected = execute(classicMode, opened.state, { ...input, actorId: 'B' }, 1500)
  assert.deepEqual(rejected, { ok: false, error: { code: 'wrong-actor' } })
  const rolled = execute(classicMode, opened.state, input, 2000)
  assert.equal(rolled.ok, true)
  assert.deepEqual(rolled, execute(classicMode, JSON.parse(saved), input, 2000))
  assert.deepEqual(rolled.events, [
    { type: 'dice-rolled', playerId: 'A', dice: [1, 5] },
    { type: 'moved', playerId: 'A', from: 'start', to: 'park' },
    { type: 'turn-started', playerId: 'B', round: 1 },
  ])

  const next = getPlayerView(classicMode, rolled.state, 'B')
  assert.equal(next.revision, view.revision + 1)
  assert.deepEqual(next.players, [
    { id: 'A', status: 'active', cash: 100, position: 'park' },
    { id: 'B', status: 'active', cash: 100, position: 'start' },
  ])
  assert.equal(next.turn.ownerId, 'B')
  assert.equal(next.decision.actorId, 'B')
  assert.deepEqual(next.legalActions, [{ type: 'roll' }])
  assert.deepEqual(getPlayerView(classicMode, rolled.state, 'A').legalActions, [])
})

test('spectators and unknown seats see the board without actions or random state', () => {
  const opened = createGame(classicMode, setup, 1000)
  assert.equal(opened.ok, true)
  for (const viewer of [null, 'unknown']) {
    const view = getPlayerView(classicMode, opened.state, viewer)
    assert.deepEqual(view.board, classicPreset.config.board)
    assert.deepEqual(view.legalActions, [])
    assert.equal('randomState' in view, false)
  }
})
