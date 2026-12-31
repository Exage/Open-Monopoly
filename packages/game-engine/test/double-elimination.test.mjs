import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { mode, rollInput, setup } from './first-turn.ts'

function thirdDouble(playerIds) {
  let landings = 0
  const rules = {
    ...mode,
    onDouble({ consecutiveDoubles }) {
      return consecutiveDoubles === 3 ? { kind: 'eliminate' } : { kind: 'bonus-roll' }
    },
    cells: {
      start: {
        validate: () => true,
        onLand() {
          landings++
          return { effect: { kind: 'credit', amount: 5 } }
        },
      },
    },
  }
  const preset = { ...setup.preset, config: { ...setup.preset.config, lapIncome: 10 } }
  const opened = createGame(rules, { ...setup, preset, playerIds, seed: 144 }, 1000)
  let state = opened.state
  for (let streak = 1; streak <= 2; streak++) {
    const roll = execute(rules, state, rollInput(state, rules), 1000 + streak)
    assert.equal(roll.ok, true)
    state = JSON.parse(JSON.stringify(roll.state))
    assert.deepEqual(state.turn, { ownerId: 'A', consecutiveDoubles: streak })
  }
  assert.equal(state.players[0].cash, 150)
  const input = rollInput(state, rules)
  const result = execute(rules, state, input, 1003)
  assert.equal(result.ok, true)
  assert.equal(result.state.revision, 3)
  assert.equal(landings, 2)
  assert.deepEqual(result.state.players, [
    { ...state.players[0], status: 'eliminated' },
    ...state.players.slice(1),
  ])
  assert.deepEqual(result.events.slice(0, 2), [
    { type: 'dice-rolled', playerId: 'A', dice: [4, 4] },
    { type: 'player-eliminated', playerId: 'A' },
  ])
  return { rules, input, state: JSON.parse(JSON.stringify(result.state)), events: result.events }
}

test('a third double can eliminate the owner before movement and pass the turn to B', () => {
  const { rules, state, events } = thirdDouble(['A', 'B', 'C'])
  assert.deepEqual(events.slice(2), [{ type: 'turn-started', playerId: 'B', round: 1 }])
  assert.deepEqual(state.turn, { ownerId: 'B', consecutiveDoubles: 0 })
  assert.deepEqual(getPlayerView(rules, state, 'A').legalActions, [])
  assert.deepEqual(getPlayerView(rules, state, 'B').legalActions, [{ type: 'roll' }])
})

test('a third double ends the match immediately when only one player remains', () => {
  const { rules, input, state, events } = thirdDouble(['A', 'B'])
  assert.deepEqual(events.slice(2), [{ type: 'game-finished', winnerId: 'B' }])
  assert.equal(state.status, 'finished')
  assert.deepEqual(state.result, { winnerId: 'B' })
  assert.equal(state.decision, null)
  const spectator = getPlayerView(rules, state, null)
  assert.deepEqual(spectator.result, state.result)
  assert.equal(spectator.decision, null)
  assert.deepEqual(spectator.legalActions, [])
  assert.deepEqual(getPlayerView(rules, state, 'B').legalActions, [])
  assert.deepEqual(execute(rules, state, input, 1004), { ok: false, error: { code: 'finished' } })
})
