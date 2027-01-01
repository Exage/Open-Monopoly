import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { classicMode, classicPreset, configurableClassicPreset } from '@open-monopoly/game-modes'

const setup = {
  matchId: 'classic-timers',
  playerIds: ['A', 'B'],
  seed: 204,
  preset: configurableClassicPreset,
}

function open(changes = {}) {
  const result = createGame(classicMode, { ...setup, ...changes }, 1000)
  assert.equal(result.ok, true)
  return result.state
}

function play(state, type, nowMs) {
  const { actorId, id } = state.decision
  const view = getPlayerView(classicMode, state, actorId)
  const action = view.legalActions.find((action) => action.type === type)
  assert.ok(action, `Expected a legal ${type} action`)
  const input = { kind: 'player', actorId, expectedRevision: view.revision, decisionId: id, action }
  const result = execute(classicMode, state, input, nowMs)
  assert.equal(result.ok, true)
  return result.state
}

function expiry({ decision }) {
  return { kind: 'expire', decisionId: decision.id, deadlineMs: decision.deadlineMs }
}

test('missing the first roll eliminates the inactive player without rolling the dice', () => {
  const state = open()
  assert.equal(getPlayerView(classicMode, state, null).decision.deadlineMs, 31_000)
  const result = execute(classicMode, state, expiry(state), 31_000)
  assert.equal(result.ok, true)
  assert.deepEqual(result.events, [
    { type: 'player-eliminated', playerId: 'A' },
    { type: 'game-finished', winnerId: 'B' },
  ])
  assert.equal(result.state.randomState, state.randomState)
  assert.equal(result.state.revision, 1)
  assert.equal(result.state.decision, null)
  assert.equal(result.state.result.winnerId, 'B')
  assert.deepEqual(execute(classicMode, result.state, expiry(state), 31_001), {
    ok: false,
    error: { code: 'stale-decision' },
  })
})

test('a purchase timeout goes straight to the bonus roll with auctions disabled', () => {
  const state = open({ seed: 4, overrides: { boardId: 'classic', auctionStep: null } })
  const offer = play(state, 'roll', 2000)
  assert.equal(offer.decision.deadlineMs, 17_000)
  const result = execute(classicMode, offer, expiry(offer), 17_000)
  assert.equal(result.ok, true)
  assert.deepEqual(result.events, [
    { type: 'purchase-declined', playerId: 'A', propertyId: 'park', price: 60 },
    { type: 'bonus-roll-granted', playerId: 'A', consecutiveDoubles: 1 },
  ])
  assert.equal(result.state.properties.park.ownerId, null)
  assert.equal(result.state.players[0].cash, 200)
  assert.equal(result.state.decision.type, 'roll')
  assert.equal(result.state.decision.actorId, 'A')
  assert.equal(result.state.decision.deadlineMs, 47_000)
})

test('a restored payment timeout settles a shortfall once before releasing titles', () => {
  const state = open({
    playerIds: ['A', 'B', 'C'],
    overrides: {
      startingCash: 20,
      startingOwnership: { kind: 'random-per-player', count: 2 },
      propertyRents: { marina: 100 },
    },
  })
  const payment = play(state, 'roll', 2000)
  const restored = JSON.parse(JSON.stringify(payment))
  assert.equal(getPlayerView(classicMode, restored, 'A').decision.deadlineMs, 62_000)
  const input = expiry(payment)
  const result = execute(classicMode, restored, input, 63_000)
  assert.equal(result.ok, true)
  assert.deepEqual(result, execute(classicMode, payment, input, 63_000))
  assert.deepEqual(result.events, [
    { type: 'assets-liquidated', playerId: 'A', amount: 70 },
    {
      type: 'bill-paid',
      billId: payment.bill.id,
      propertyId: 'marina',
      debtorId: 'A',
      creditorId: 'B',
      assessedAmount: 100,
      paidAmount: 90,
      creditedAmount: 90,
    },
    { type: 'property-released', propertyId: 'garden', playerId: 'A' },
    { type: 'property-released', propertyId: 'arcade', playerId: 'A' },
    { type: 'player-eliminated', playerId: 'A' },
    { type: 'turn-started', playerId: 'B', round: 1 },
  ])
  const next = result.state
  assert.equal(next.bill, null)
  assert.equal(next.decision.actorId, 'B')
  assert.equal(next.decision.deadlineMs, 93_000)
  assert.deepEqual(execute(classicMode, next, input, 63_001), {
    ok: false,
    error: { code: 'stale-decision' },
  })
  assert.deepEqual(
    next.players.map((player) => player.cash),
    [0, 110, 20]
  )
})

test('a room can disable only purchase deadlines and set different roll and payment durations', () => {
  const timers = {
    ...configurableClassicPreset.config.timers,
    roll: 5000,
    purchase: null,
    payment: 8000,
  }
  const state = open({ overrides: { boardId: 'classic', timers } })
  assert.equal(state.decision.deadlineMs, 6000)
  const offer = play(state, 'roll', 2000)
  assert.equal(offer.decision.deadlineMs, null)
  const bought = play(offer, 'buy', 100_000)
  assert.equal(bought.decision.deadlineMs, 105_000)
  const payment = play(bought, 'roll', 101_000)
  assert.equal(payment.decision.deadlineMs, 109_000)

  // B can afford the rent but still leaves the match on timeout.
  const result = execute(classicMode, payment, expiry(payment), 109_000)
  assert.equal(result.ok, true)
  assert.equal(result.state.result.winnerId, 'A')
  assert.deepEqual(
    result.state.players.map((player) => player.cash),
    [165, 195]
  )
})

test('fixed and explicitly untimed matches progress by player commands alone', () => {
  for (const state of [
    open({ preset: classicPreset }),
    open({ overrides: { boardId: 'classic', timers: null } }),
  ]) {
    assert.equal(state.decision.deadlineMs, null)
    const offer = play(state, 'roll', 100_000)
    assert.equal(offer.decision.deadlineMs, null)
    const bought = play(offer, 'buy', 200_000)
    const payment = play(bought, 'roll', 300_000)
    assert.equal(payment.decision.deadlineMs, null)
    const paid = play(payment, 'pay', 400_000)
    assert.equal(paid.bill, null)
    assert.equal(paid.decision.actorId, 'A')
    assert.equal(paid.decision.deadlineMs, null)
  }
})
