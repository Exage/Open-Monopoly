import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute } from '@open-monopoly/game-engine'
import { mode, rollInput, setup } from './first-turn.ts'

function rollDouble(outcome) {
  const rules = {
    ...mode,
    onDouble: () => outcome,
    cells: {
      start: {
        validate: () => true,
        onLand: () => ({ effect: { kind: 'credit', amount: 5 } }),
      },
    },
  }
  const board = [
    { id: 'start', type: 'start' },
    { id: 'ferry', type: 'transfer', targetId: 'jail', resolveLanding: true },
    { id: 'jail', type: 'transfer', targetId: 'start', resolveLanding: true },
  ]
  const preset = { config: { board, startingCash: 100, lapIncome: 10 }, editable: [] }
  const { state } = createGame(rules, { ...setup, seed: 26, preset }, 1000)
  const before = JSON.parse(JSON.stringify(state))
  const result = execute(rules, state, rollInput(state, rules), 2000)
  assert.deepEqual(state, before)
  return result
}

function direct(from, to) {
  return { type: 'moved', playerId: 'A', direction: 'direct', from, passed: [], to }
}

const dice = { type: 'dice-rolled', playerId: 'A', dice: [2, 2] }
const handoff = { type: 'turn-started', playerId: 'B', round: 1 }

test('a double can move directly and resolve a transfer chain without collecting lap income', () => {
  const move = { kind: 'move', targetId: 'ferry' }
  const resolved = rollDouble({ ...move, resolveLanding: true })
  assert.equal(resolved.ok, true)
  assert.deepEqual(resolved.events, [
    dice,
    direct('start', 'ferry'),
    direct('ferry', 'jail'),
    direct('jail', 'start'),
    { type: 'cash-credited', playerId: 'A', reason: 'start-landing-bonus', amount: 5 },
    handoff,
  ])
  assert.equal(resolved.state.players[0].cash, 105)
  assert.equal(resolved.state.players[0].position, 'start')
  assert.deepEqual(resolved.state.turn, { ownerId: 'B', consecutiveDoubles: 0 })

  const stopped = rollDouble({ ...move, resolveLanding: false })
  assert.equal(stopped.ok, true)
  assert.deepEqual(stopped.events, [dice, direct('start', 'ferry'), handoff])
  assert.equal(stopped.state.players[0].position, 'ferry')
})

test('going to jail replaces the dice movement and suppresses the destination effect', () => {
  const { state, events } = rollDouble({ kind: 'go-to-jail', targetId: 'jail' })
  assert.deepEqual(events.slice(0, 2), [dice, direct('start', 'jail')])
  assert.equal(events[2].type, 'sent-to-jail')
  assert.deepEqual(events.slice(3), [handoff])
  assert.equal(state.players[0].position, 'jail')
  assert.equal(state.players[0].cash, 100)
  assert.equal(state.decision.actorId, 'B')
})

test('invalid double destinations or landing flags reject the entire roll', () => {
  for (const outcome of [
    { kind: 'move', targetId: 'missing', resolveLanding: true },
    { kind: 'go-to-jail', targetId: 'missing' },
    { kind: 'move', targetId: 'ferry' },
    { kind: 'move', targetId: 'ferry', resolveLanding: 1 },
  ]) {
    assert.deepEqual(rollDouble(outcome), { ok: false, error: { code: 'wrong-mode' } })
  }
})
