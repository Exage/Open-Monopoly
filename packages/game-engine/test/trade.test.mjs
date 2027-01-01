import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { setup } from './first-turn.ts'

const mode = {
  id: 'trade',
  version: 1,
  canManageProperty: () => true,
  canSurrender: () => true,
  onTimeout: () => 'reject',
  onProperty: ({ ownerId }) => (ownerId === null ? 'purchase' : 'rent'),
}
const rent = { kind: 'level', amounts: [5, 35], fullSetRent: 10, buildCost: 25 }
const board = [
  { id: 'home', type: 'start' },
  { id: 'grove', type: 'property', groupId: 'green', price: 40, rent },
  { id: 'park', type: 'property', groupId: 'green', price: 40, rent },
  { id: 'pier', type: 'property', groupId: 'blue', price: 40, rent: 10 },
  { id: 'mill', type: 'property', groupId: 'blue', price: 120, rent: 10 },
  { id: 'port', type: 'property', groupId: 'blue', price: 40, rent: 10 },
  { id: 'east', type: 'property', groupId: 'blue', price: 40, rent: 10 },
  { id: 'west', type: 'property', groupId: 'blue', price: 40, rent: 10 },
]
const offer = {
  type: 'offer-trade',
  recipientId: 'B',
  give: { cash: 0, propertyIds: ['park'] },
  receive: { cash: 25, propertyIds: [] },
}
const parties = { proposerId: 'A', recipientId: 'B' }

// Both seeds deal green to A, pier and port to B, east and west to C, leaving mill free.
function open(seed = 1905, tradeLimit = 2) {
  const config = {
    board,
    groups: ['green', 'blue'],
    startingCash: 100,
    startingOwnership: { kind: 'random-per-player', count: 2 },
    mortgage: { advancePercent: 50, redemptionPercent: 55, durationRounds: 3 },
    saleRefundPercent: 50,
    timers: { roll: 1000, purchase: 500, payment: 500, trade: 100 },
    tradeLimit,
  }
  const preset = { config, editable: [] }
  const result = createGame(mode, { ...setup, seed, playerIds: ['A', 'B', 'C'], preset }, 0)
  assert.equal(result.ok, true, result.error?.field)
  return result.state
}

function command(state, action, actorId = state.decision.actorId) {
  return {
    kind: 'player',
    actorId,
    expectedRevision: state.revision,
    decisionId: state.decision.id,
    action,
  }
}

function play(state, action, nowMs = 10) {
  const before = globalThis.structuredClone(state)
  const result = execute(mode, state, command(state, action), nowMs)
  assert.equal(result.ok, true, result.error?.code)
  assert.deepEqual(state, before)
  assert.equal(result.state.revision, state.revision + 1)
  if (action.type !== 'roll') {
    assert.equal(result.state.randomState, state.randomState)
  }
  return result
}

function reject(state, action, actorId, nowMs = 20) {
  const before = globalThis.structuredClone(state)
  const result = execute(mode, state, command(state, action, actorId), nowMs)
  assert.equal(result.ok, false, JSON.stringify(action))
  assert.equal('events' in result, false)
  assert.deepEqual(state, before)
}

function offers(state) {
  return getPlayerView(mode, state, 'A').legalActions.filter((a) => a.type === 'offer-trade')
}

test('only the two parties see terms and only the recipient can answer the pending trade', () => {
  const state = open()
  assert.deepEqual(
    offers(state).find((a) => a.recipientId === 'B'),
    {
      type: 'offer-trade',
      recipientId: 'B',
      givePropertyIds: ['grove', 'park'],
      receivePropertyIds: ['pier', 'port'],
      maxGiveCash: 100,
      maxReceiveCash: 100,
    }
  )
  const terms = {
    give: { cash: 5, propertyIds: ['park'] },
    receive: { cash: 25, propertyIds: ['pier'] },
  }
  const input = globalThis.structuredClone({ ...offer, ...terms })
  const { state: pending, events } = play(state, input)
  input.give.propertyIds.length = 0
  assert.deepEqual(events, [{ type: 'trade-offered', ...parties }])
  assert.equal(pending.turn.ownerId, 'A')
  assert.equal(pending.decision.type, 'trade')
  assert.equal(pending.decision.actorId, 'B')
  for (const id of ['A', 'B']) {
    const view = getPlayerView(mode, pending, id)
    assert.deepEqual(view.trade, terms)
    view.trade.give.propertyIds.length = 0
    assert.deepEqual(
      view.legalActions.map((a) => a.type).sort(),
      id === 'B' ? ['accept', 'reject'] : []
    )
  }
  const other = play(state, offer)
  for (const id of ['C', null, 'unknown']) {
    const view = getPlayerView(mode, pending, id)
    assert.equal('trade' in view, false)
    assert.deepEqual(view, getPlayerView(mode, other.state, id))
  }
  reject(pending, { type: 'accept' }, 'A')
  reject(pending, { type: 'reject' }, 'C')
  reject(pending, { ...offer, recipientId: 'C', give: { cash: 0, propertyIds: ['pier'] } })
  const accepted = play(pending, { type: 'accept' }, 50)
  assert.equal(accepted.state.decision.type, 'roll')
  assert.equal(accepted.state.decision.deadlineMs, 1050)
  assert.equal(accepted.state.properties.park.ownerId, 'B')
  assert.equal(accepted.state.properties.pier.ownerId, 'A')
  assert.deepEqual(
    accepted.state.players.map((p) => p.cash),
    [120, 80, 100]
  )
  assert.equal(
    getPlayerView(mode, accepted.state, 'A').legalActions.some((a) => a.type === 'build'),
    false
  )
})

test('accepting a saved trade funds the same purchase and preserves the bonus roll', () => {
  const purchase = play(open(), { type: 'roll' }).state
  assert.equal(purchase.decision.propertyId, 'mill')
  reject(purchase, { type: 'buy' })
  const pending = play(purchase, offer, 30).state
  const restored = JSON.parse(JSON.stringify(pending))
  const { state, events } = play(restored, { type: 'accept' }, 50)
  assert.deepEqual(events, [{ type: 'trade-accepted', ...parties }])
  assert.deepEqual(
    state.players.map((p) => p.cash),
    [125, 75, 100]
  )
  assert.equal(state.properties.park.ownerId, 'B')
  assert.notEqual(state.decision.id, purchase.decision.id)
  assert.deepEqual(state.decision, { ...purchase.decision, id: state.decision.id, deadlineMs: 550 })
  assert.deepEqual(state.move, purchase.move)
  const bought = play(state, { type: 'buy' }, 60).state
  assert.equal(bought.players[0].cash, 5)
  assert.equal(bought.turn.consecutiveDoubles, 1)
})

test('rejections and timeouts consume the same move allowance until a bonus roll begins', () => {
  const start = open()
  const first = play(start, offer).state
  const declined = play(first, { type: 'reject' }, 20)
  assert.deepEqual(declined.events, [{ type: 'trade-rejected', ...parties }])
  assert.equal(declined.state.turn.offersMade, 1)
  assert.notEqual(declined.state.decision.id, start.decision.id)
  const purchase = play(declined.state, { type: 'roll' }, 30).state
  const second = play(purchase, offer, 40).state
  const expiry = { kind: 'expire', decisionId: second.decision.id, deadlineMs: 140 }
  const result = execute(mode, second, expiry, 140)
  assert.deepEqual(result.events, declined.events)
  const resumed = result.state
  assert.deepEqual(resumed.properties, start.properties)
  assert.deepEqual(resumed.players, purchase.players)
  assert.equal(resumed.turn.offersMade, 2)
  assert.deepEqual(offers(resumed), [])
  reject(resumed, offer, 'A', 145)
  const bonus = play(resumed, { type: 'decline' }, 150).state
  assert.equal(bonus.turn.consecutiveDoubles, 1)
  assert.equal(offers(bonus).length, 2)
})

test('invalid proposals and ineligible titles cannot change either side or consume an offer', () => {
  const state = open()
  reject(open(1905, 0), offer)
  for (const changes of [
    { recipientId: 'A' },
    { recipientId: 'unknown' },
    { give: { cash: 1, propertyIds: [] } },
    { give: { cash: 0, propertyIds: ['park', 'park'] } },
    { give: { cash: 0, propertyIds: ['park', 'east'] } },
    { give: { cash: 0, propertyIds: ['mill'] } },
    { receive: { cash: 2, propertyIds: ['park'] } },
    { receive: { cash: 25, propertyIds: [], valuation: 1 } },
    ...[0, -1, 0.1, 101, Infinity].map((cash) => ({ receive: { cash, propertyIds: [] } })),
  ]) {
    reject(state, { ...offer, ...changes })
  }
  for (const action of [
    { type: 'build', propertyId: 'grove' },
    { type: 'mortgage', propertyId: 'park' },
  ]) {
    const changed = play(state, action).state
    assert.ok(offers(changed).every((a) => !a.givePropertyIds.includes('park')))
    reject(changed, offer)
  }
  const payment = play(open(5275), { type: 'roll' }).state
  assert.equal(payment.bill.propertyId, 'pier')
  reject(payment, { ...offer, receive: { cash: 0, propertyIds: ['pier'] } })
})

test('acceptance rechecks ownership, cash and eligibility before exchanging anything', () => {
  const pending = play(open(), offer).state
  for (const alter of [
    (state) => {
      state.players[1].cash = 24
    },
    (state) => {
      state.properties.park.ownerId = 'C'
    },
    (state) => {
      state.properties.park.mortgageExpiryRound = 2
    },
    (state) => {
      state.trade.give.propertyIds.push('park')
    },
  ]) {
    const restored = JSON.parse(JSON.stringify(pending))
    alter(restored)
    reject(restored, { type: 'accept' })
  }
})

test('a saved trade cannot be redirected or expose malformed terms', () => {
  const pending = play(open(), offer).state
  for (const change of [
    (s) => {
      s.decision.actorId = 'C'
    },
    (s) => {
      s.trade.give.propertyIds = null
    },
    (s) => {
      s.trade.receive = null
    },
  ]) {
    const saved = JSON.parse(JSON.stringify(pending))
    change(saved)
    for (const id of ['A', 'B', 'C', null]) {
      const view = getPlayerView(mode, saved, id)
      assert.equal('trade' in view, false)
      assert.deepEqual(view.legalActions, [])
    }
    reject(saved, { type: 'accept' })
  }
})

test('a trade cannot leave a mode without surrender unable to settle the pending bill', () => {
  const rules = { ...mode, canSurrender: () => false, canManageProperty: () => false }
  const state = open(5275, 1)
  const due = execute(rules, state, command(state, { type: 'roll' }), 1).state
  assert.equal(due.bill.assessedAmount, 10)
  const spend = {
    type: 'offer-trade',
    recipientId: 'C',
    give: { cash: 100, propertyIds: [] },
    receive: { cash: 0, propertyIds: ['east'] },
  }
  assert.deepEqual(execute(rules, due, command(due, spend), 2), {
    ok: false,
    error: { code: 'illegal-action' },
  })
  const affordable = { ...spend, give: { cash: 90, propertyIds: [] } }
  const pending = execute(rules, due, command(due, affordable), 3).state
  const restored = JSON.parse(JSON.stringify(pending))
  restored.trade.give.cash = 100
  assert.equal(execute(rules, restored, command(restored, { type: 'accept' }), 4).ok, false)
  const accepted = execute(rules, pending, command(pending, { type: 'accept' }), 4).state
  assert.deepEqual(accepted.bill, due.bill)
  assert.deepEqual(getPlayerView(rules, accepted, 'A').legalActions, [{ type: 'pay' }])
})
