import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { setup } from './first-turn.ts'

const rules = {
  id: 'harbor',
  version: 1,
  onProperty({ ownerId, actorId, rent }) {
    if (ownerId === null) {
      return 'purchase'
    }
    return ownerId !== actorId && rent > 0 ? 'rent' : 'finish'
  },
  canSurrender: () => true,
}
const pier = { id: 'pier', type: 'property', groupId: 'blue', price: 40, rent: 80 }
const port = { ...pier, id: 'port', price: 30, rent: 90 }
const board = [{ id: 'home', type: 'start' }, pier, port, { id: 'park', type: 'empty' }]

function open(seed, settings = {}, mode = rules) {
  const config = { startingCash: 100, groups: ['blue'], board, ...settings }
  return createGame(mode, { ...setup, seed, preset: { config, editable: [] } }, 1000)
}

function command(state, action) {
  return {
    kind: 'player',
    actorId: state.decision.actorId,
    decisionId: state.decision.id,
    expectedRevision: state.revision,
    action,
  }
}

function play(state, type, mode = rules) {
  const before = JSON.parse(JSON.stringify(state))
  const view = getPlayerView(mode, state, state.turn.ownerId)
  assert.ok(view.legalActions.some((action) => action.type === type))
  const result = execute(mode, state, command(state, { type }), 2000 + state.revision)
  assert.equal(result.ok, true, result.error?.code)
  assert.deepEqual(state, before)
  assert.equal(result.state.revision, state.revision + 1)
  if (type !== 'roll') {
    assert.equal(result.state.randomState, state.randomState)
  }
  return result
}

function reject(state, action, code, mode = rules) {
  const before = JSON.parse(JSON.stringify(state))
  assert.deepEqual(execute(mode, state, command(state, action), 2000 + state.revision), {
    ok: false,
    error: { code },
  })
  assert.deepEqual(state, before)
}

test('property prices and rent must both be nonnegative safe integers', () => {
  for (const field of ['price', 'rent']) {
    for (const value of [
      undefined,
      null,
      '1',
      -1,
      0.1,
      NaN,
      Infinity,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      assert.deepEqual(open(4, { board: board.with(2, { ...port, [field]: value }) }), {
        ok: false,
        error: { code: 'invalid-config', field: 'board' },
      })
    }
  }
})

test('a double waits for the quoted purchase and resumes once after a buy or decline', () => {
  const rolled = play(open(4, { startingCash: 30 }).state, 'roll')
  assert.deepEqual(
    rolled.events.map((event) => event.type),
    ['dice-rolled', 'moved', 'purchase-offered']
  )
  const offer = JSON.parse(JSON.stringify(rolled.state))
  assert.deepEqual(offer.move, { dice: [1, 1], direction: 'forward', bonusRoll: true })
  assert.equal(offer.decision.propertyId, 'port')
  assert.equal(offer.decision.price, 30)
  for (const action of [
    { type: 'buy', price: 0 },
    { type: 'buy', propertyId: 'pier' },
    { type: 'roll' },
  ]) {
    reject(offer, action, 'illegal-action')
  }
  for (const type of ['buy', 'decline']) {
    const { state, events } = play(offer, type)
    assert.equal(state.properties.port.ownerId, type === 'buy' ? 'A' : null)
    assert.equal(state.players[0].cash, type === 'buy' ? 0 : 30)
    assert.equal(state.move, null)
    assert.equal(state.decision.type, 'roll')
    assert.notEqual(state.decision.id, offer.decision.id)
    assert.deepEqual(events.at(-1), {
      type: 'bonus-roll-granted',
      playerId: 'A',
      consecutiveDoubles: 1,
    })
  }
  const exit = play(offer, 'surrender')
  assert.equal(exit.state.properties.port.ownerId, null)
  assert.equal(exit.state.players[0].cash, 30)
  assert.equal(exit.state.result.winnerId, 'B')
  assert.equal(exit.state.move, null)
})

function visit(settings = {}, mode = rules) {
  // A rolls 4+2 and buys port. B rolls 3+3 onto the same title.
  const offer = play(open(16, settings, mode).state, 'roll', mode)
  const bought = play(offer.state, 'buy', mode)
  return play(bought.state, 'roll', mode)
}

test('the bill and bonus survive a save, isolated from the event, view and later tariffs', () => {
  const { state, events } = visit()
  assert.deepEqual(
    events.map((event) => event.type),
    ['dice-rolled', 'moved', 'bill-opened']
  )
  events.at(-1).bill.assessedAmount = 1
  const restored = JSON.parse(JSON.stringify(state))
  restored.config.board[2].rent = 5
  restored.bill.privateData = 'hidden'
  restored.properties.port.privateData = 'hidden'
  restored.decision.privateData = 'hidden'
  restored.move.privateData = 'hidden'
  for (const viewer of [null, 'missing', 'A']) {
    const view = getPlayerView(rules, restored, viewer)
    assert.deepEqual(view.legalActions, [])
    assert.deepEqual(view.bill, state.bill)
    assert.deepEqual(view.properties, state.properties)
    assert.deepEqual(view.decision, state.decision)
    assert.deepEqual(view.move, state.move)
    view.bill.assessedAmount = 2
    view.properties.port.ownerId = null
    view.move.dice[0] = 4
  }
  for (const action of [
    { type: 'pay', amount: 1 },
    { type: 'pay', creditorId: 'B' },
    { type: 'decline' },
  ]) {
    reject(restored, action, 'illegal-action')
  }
  const paid = play(restored, 'pay')
  assert.deepEqual(
    paid.state.players.map((player) => player.cash),
    [160, 10]
  )
  assert.equal(paid.state.bill, null)
  assert.equal(paid.state.move, null)
  assert.deepEqual(
    paid.events.map((event) => event.type),
    ['bill-paid', 'bonus-roll-granted']
  )
  assert.equal(paid.state.decision.actorId, 'B')

  const exit = play(restored, 'surrender')
  assert.deepEqual(
    exit.state.players.map((player) => player.cash),
    [160, 10]
  )
  assert.deepEqual(
    exit.events.map((event) => event.type),
    ['bill-paid', 'player-eliminated', 'game-finished']
  )
  assert.equal(exit.state.result.winnerId, 'A')
  assert.equal(exit.state.bill, null)
  assert.equal(exit.state.move, null)
})

test('a shortfall leaves the bill open until surrender pays available cash and releases titles', () => {
  // A buys pier, B buys port, then A lands on port with only 60 left.
  let state = open(197).state
  for (const type of ['roll', 'buy', 'roll', 'buy', 'roll']) {
    state = play(state, type).state
  }
  assert.equal(state.properties.pier.ownerId, 'A')
  assert.equal(state.bill.assessedAmount, 90)
  assert.deepEqual(getPlayerView(rules, state, 'A').legalActions, [{ type: 'surrender' }])
  reject(state, { type: 'pay' }, 'insufficient-funds')
  const exit = play(state, 'surrender')
  assert.deepEqual(exit.events, [
    {
      type: 'bill-paid',
      billId: state.bill.id,
      debtorId: 'A',
      creditorId: 'B',
      propertyId: 'port',
      assessedAmount: 90,
      paidAmount: 60,
      creditedAmount: 60,
    },
    { type: 'property-released', propertyId: 'pier', playerId: 'A' },
    { type: 'player-eliminated', playerId: 'A' },
    { type: 'game-finished', winnerId: 'B' },
  ])
  assert.deepEqual(
    exit.state.players.map((player) => player.cash),
    [0, 130]
  )
  assert.deepEqual(exit.state.properties, { pier: { ownerId: null }, port: { ownerId: 'B' } })
  assert.equal(exit.state.bill, null)
  assert.equal(exit.state.decision, null)
})

test('surrender releases every title even when the remaining player has no cash', () => {
  const free = board.map((cell) =>
    cell.type === 'property' ? { ...cell, price: 0, rent: 0 } : cell
  )
  let state = open(66, { board: free, startingCash: 0 }).state
  for (const type of ['roll', 'buy', 'roll', 'buy', 'roll']) {
    state = play(state, type).state
  }
  assert.deepEqual(state.properties, { pier: { ownerId: 'A' }, port: { ownerId: 'A' } })
  assert.equal(state.turn.ownerId, 'A')
  const exit = play(state, 'surrender')
  assert.deepEqual(exit.state.properties, { pier: { ownerId: null }, port: { ownerId: null } })
  assert.equal(exit.state.result.winnerId, 'B')
})

test('invalid saved terms, ownership and balances reject both the view action and command', () => {
  const offer = play(open(16).state, 'roll').state
  const { state } = visit()
  for (const snapshot of [
    { ...offer, decision: { ...offer.decision, price: 0 } },
    { ...offer, properties: { ...offer.properties, port: { ownerId: 'B' } } },
    { ...offer, move: { ...offer.move, bonusRoll: true } },
    { ...offer, move: { ...offer.move, dice: null } },
    { ...state, bill: { ...state.bill, id: 'other' } },
    { ...state, bill: { ...state.bill, assessedAmount: -1 } },
    { ...state, bill: { ...state.bill, creditorId: 'B' } },
    {
      ...state,
      players: state.players.with(0, { ...state.players[0], cash: Number.MAX_SAFE_INTEGER }),
    },
  ]) {
    const action = snapshot.decision.type === 'payment' ? 'pay' : 'buy'
    assert.deepEqual(getPlayerView(rules, snapshot, snapshot.turn.ownerId).legalActions, [])
    reject(snapshot, { type: action }, 'invalid-state')
  }
})

test('a bad mode or overflowing payment cannot commit a roll with an unanswerable decision', () => {
  const state = open(16, { startingCash: Number.MAX_SAFE_INTEGER }).state
  const bought = play(play(state, 'roll').state, 'buy').state
  reject(bought, { type: 'roll' }, 'invalid-state')
  reject(state, { type: 'roll' }, 'wrong-mode', { ...rules, onProperty: () => 'rent' })
  reject(state, { type: 'surrender' }, 'wrong-mode', { ...rules, getWinner: () => 'A' })
  const noExit = { ...rules, canSurrender: () => false }
  const poor = open(16, { startingCash: 30 }, noExit).state
  const owner = play(play(poor, 'roll', noExit).state, 'buy', noExit).state
  reject(owner, { type: 'roll' }, 'wrong-mode', noExit)
})
