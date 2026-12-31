import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { mode, rollInput, setup } from './first-turn.ts'

function roll(state, rules = mode) {
  const before = JSON.parse(JSON.stringify(state))
  const result = execute(rules, state, rollInput(state, rules), 2000 + state.revision)
  assert.equal(result.ok, true)
  assert.deepEqual(state, before)
  assert.equal(result.state.revision, state.revision + 1)
  assert.notEqual(result.state.decision.id, state.decision.id)
  assert.equal(result.state.decision.actorId, result.state.turn.ownerId)
  return result
}

test('doubles grant a bonus by default and a mode can treat them as ordinary rolls', () => {
  const defaults = {
    id: 'default-doubles',
    version: 1,
    cells: {
      start: {
        validate: () => true,
        onLand: () => ({ effect: { kind: 'credit', amount: 5 } }),
      },
    },
  }
  const ordinary = { ...defaults, id: 'ordinary-doubles', onDouble: () => ({ kind: 'end-turn' }) }
  const match = { ...setup, seed: 26 }
  const bonus = roll(createGame(defaults, match, 1000).state, defaults)
  const normal = roll(createGame(ordinary, match, 1000).state, ordinary)
  assert.deepEqual(bonus.events[0].dice, [2, 2])
  assert.deepEqual(bonus.events.slice(0, -1), normal.events.slice(0, -1))
  assert.equal(normal.state.players[0].cash, 105)
  assert.deepEqual(bonus.state.players, normal.state.players)
  assert.deepEqual(bonus.state.turn, { ownerId: 'A', consecutiveDoubles: 1 })
  assert.deepEqual(normal.state.turn, { ownerId: 'B', consecutiveDoubles: 0 })
  assert.equal(bonus.events.at(-1).type, 'bonus-roll-granted')
  assert.equal(normal.events.at(-1).type, 'turn-started')
})

test('the mode sees only doubles, including the current pair and the position before moving', () => {
  const calls = []
  const rules = {
    ...mode,
    onDouble(context) {
      calls.push({ ...context, dice: [...context.dice] })
      context.dice[0] = 1
      return { kind: 'bonus-roll' }
    },
  }
  const opened = createGame(rules, setup, 1000)
  const first = roll(opened.state, rules)
  assert.deepEqual(calls, [])
  const second = roll(first.state, rules)
  assert.deepEqual(calls, [
    { ownerId: 'B', consecutiveDoubles: 1, dice: [6, 6], round: 1, position: 'start' },
  ])
  assert.deepEqual(second.events[0].dice, [6, 6])
  assert.equal(second.state.players[1].position, 'start')
})

test('a landing can schedule a skip without consuming the bonus roll or stacking skips', () => {
  const rules = {
    ...mode,
    onDouble: () => ({ kind: 'bonus-roll' }),
    cells: {
      start: {
        validate: () => true,
        onLand: () => ({ effect: { kind: 'skip-next-turn' } }),
      },
    },
  }
  const opened = createGame(rules, { ...setup, seed: 26 }, 1000)
  const first = roll(opened.state, rules)
  assert.deepEqual(first.events[0].dice, [2, 2])
  assert.deepEqual(first.events.slice(2), [
    { type: 'turn-skip-scheduled', playerId: 'A' },
    { type: 'bonus-roll-granted', playerId: 'A', consecutiveDoubles: 1 },
  ])
  const saved = JSON.parse(JSON.stringify(first.state))
  const view = getPlayerView(rules, saved, 'A')
  assert.equal(view.players[0].skipNextTurn, true)
  assert.deepEqual(view.legalActions, [{ type: 'roll' }])
  assert.equal('decisionSequence' in view, false)
  const stale = { ...rollInput(saved, rules), decisionId: opened.state.decision.id }
  assert.deepEqual(execute(rules, saved, stale, 2001), {
    ok: false,
    error: { code: 'stale-decision' },
  })

  const bonus = roll(saved, rules)
  assert.equal(bonus.state.players[0].position, 'start')
  assert.equal(bonus.state.players[0].skipNextTurn, true)
  assert.deepEqual(bonus.events.slice(2), [{ type: 'turn-started', playerId: 'B', round: 1 }])
  const next = roll(bonus.state, rules)
  assert.deepEqual(next.events.slice(2), [
    { type: 'turn-skipped', playerId: 'A', round: 2 },
    { type: 'turn-started', playerId: 'B', round: 2 },
  ])
  assert.equal(next.state.players[0].skipNextTurn, false)
  assert.equal(roll(next.state, rules).state.turn.ownerId, 'A')
})

test('a mode can end a streak even when the regular turn returns to the same player', () => {
  const rules = {
    ...mode,
    onDouble: ({ ownerId, consecutiveDoubles }) =>
      ownerId === 'B' && consecutiveDoubles === 1 ? { kind: 'bonus-roll' } : { kind: 'end-turn' },
  }
  const opened = createGame(rules, setup, 1000)
  const atB = roll(opened.state, rules).state
  atB.players[0].skipNextTurn = true
  const first = roll(atB, rules)
  assert.deepEqual(first.state.turn, { ownerId: 'B', consecutiveDoubles: 1 })
  assert.equal(first.state.round, 1)
  const second = roll(first.state, rules)
  assert.deepEqual(second.events[0].dice, [4, 4])
  assert.deepEqual(second.events.slice(2), [
    { type: 'turn-skipped', playerId: 'A', round: 2 },
    { type: 'turn-started', playerId: 'B', round: 2 },
  ])
  assert.deepEqual(second.state.turn, { ownerId: 'B', consecutiveDoubles: 0 })
})

test('invalid double outcomes reject the whole roll and preserve the dice', () => {
  for (const outcome of [true, false, undefined, null, { kind: 'unknown' }]) {
    const rules = { ...mode, onDouble: () => outcome }
    const { state } = createGame(rules, { ...setup, seed: 26 }, 1000)
    const before = JSON.parse(JSON.stringify(state))
    assert.deepEqual(execute(rules, state, rollInput(state, rules), 2000), {
      ok: false,
      error: { code: 'wrong-mode' },
    })
    assert.deepEqual(state, before)
  }
})

test('wrapping past an eliminated first seat starts the next round in seat order', () => {
  const playerIds = ['A', 'B', 'C']
  const opened = createGame(mode, { ...setup, playerIds }, 1000)
  const atC = roll(roll(opened.state).state).state
  assert.equal(atC.turn.ownerId, 'C')
  const restored = JSON.parse(JSON.stringify(atC))
  restored.players[0].status = 'eliminated'

  const { state, events } = roll(restored)
  assert.deepEqual(events.slice(2), [{ type: 'turn-started', playerId: 'B', round: 2 }])
  assert.equal(state.round, 2)
  assert.equal(state.turn.ownerId, 'B')
  assert.deepEqual(
    state.players.map((player) => player.id),
    playerIds
  )
  assert.deepEqual(state.players[0], restored.players[0])
})

test('a pending skip consumes exactly one regular turn and keeps the seat active', () => {
  const opened = createGame(mode, { ...setup, playerIds: ['A', 'B', 'C'] }, 1000)
  const restored = JSON.parse(JSON.stringify(opened.state))
  restored.players[1].skipNextTurn = true

  const { state, events } = roll(restored)
  assert.deepEqual(events.slice(2), [
    { type: 'turn-skipped', playerId: 'B', round: 1 },
    { type: 'turn-started', playerId: 'C', round: 1 },
  ])
  assert.deepEqual(state.players[1], opened.state.players[1])
  const atA = roll(state).state
  assert.equal(atA.turn.ownerId, 'A')
  const atB = roll(atA).state
  assert.equal(atB.turn.ownerId, 'B')
  assert.equal(atB.round, 2)
})

test('when everyone skips, each wrap advances the round and each skip is used once', () => {
  const opened = createGame(mode, setup, 1000)
  const restored = JSON.parse(JSON.stringify(roll(opened.state).state))
  for (const player of restored.players) {
    player.skipNextTurn = true
  }

  const { state, events } = roll(restored)
  assert.deepEqual(events.slice(2), [
    { type: 'turn-skipped', playerId: 'A', round: 2 },
    { type: 'turn-skipped', playerId: 'B', round: 2 },
    { type: 'turn-started', playerId: 'A', round: 3 },
  ])
  assert.equal(state.round, 3)
  assert.equal(state.turn.ownerId, 'A')
  assert.ok(state.players.every((player) => player.skipNextTurn === false))
})
