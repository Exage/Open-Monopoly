import assert from 'node:assert/strict'
import test from 'node:test'
import { execute, getPlayerView } from '@open-monopoly/game-engine'
import { mode, opened, roll, rolled } from './first-turn.ts'

test('views expose only public fields and the actions of the viewer', () => {
  const { state } = opened
  const snapshot = JSON.parse(JSON.stringify(state))
  snapshot.players[0].privateData = 'hidden'
  snapshot.config.board[0].privateData = 'hidden'
  snapshot.turn.privateData = 'hidden'
  snapshot.decision.privateData = 'hidden'

  for (const viewer of ['A', 'B', null, 'unknown']) {
    assert.deepEqual(getPlayerView(mode, snapshot, viewer), {
      matchId: state.matchId,
      revision: 0,
      status: 'playing',
      round: 1,
      board: state.config.board,
      players: state.players,
      properties: {},
      move: null,
      bill: null,
      turn: state.turn,
      decision: state.decision,
      legalActions: viewer === 'A' ? [{ type: 'roll' }] : [],
    })
  }
})

test('reading or editing a view cannot change the snapshot or the next roll', () => {
  const state = JSON.parse(JSON.stringify(opened.state))
  const view = getPlayerView(mode, state, 'A')
  view.players[0].cash = 0
  view.board[0].id = 'changed'
  view.turn.ownerId = 'B'
  view.decision.actorId = 'B'
  view.legalActions.length = 0

  assert.deepEqual(state, opened.state)
  assert.deepEqual(getPlayerView(mode, state, 'A').legalActions, [roll.action])
  assert.deepEqual(execute(mode, state, roll, 2000), rolled)
})

test('the same eligibility checks govern the roll prompt and the submitted command', () => {
  const { state } = opened
  for (const changes of [
    { turn: { ownerId: 'B' } },
    { decision: { ...state.decision, actorId: 'B' } },
    { players: [{ ...state.players[0], status: 'eliminated' }, state.players[1]] },
    { players: [{ ...state.players[0], position: 'missing' }, state.players[1]] },
    { status: 'finished', turn: null, decision: null, result: { winnerId: 'B' } },
  ]) {
    const snapshot = { ...state, ...changes }
    assert.deepEqual(getPlayerView(mode, snapshot, 'A').legalActions, [])
    assert.equal(execute(mode, snapshot, roll, 2000).ok, false)
  }
})

test('a restored match requires the same mode and rules version before showing a view', () => {
  const restored = JSON.parse(JSON.stringify(rolled.state))
  for (const mismatch of [
    { ...mode, id: 'other' },
    { ...mode, version: mode.version + 1 },
  ]) {
    assert.throws(() => getPlayerView(mismatch, restored, null), /wrong-mode/)
  }
  assert.deepEqual(getPlayerView(mode, restored, 'B'), getPlayerView(mode, rolled.state, 'B'))
})
