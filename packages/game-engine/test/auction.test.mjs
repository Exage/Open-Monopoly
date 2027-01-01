import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { setup } from './first-turn.ts'

const mode = {
  id: 'auction',
  version: 1,
  onProperty: () => 'purchase',
  onTimeout: (type) => (type === 'bid' ? 'withdraw' : 'decline'),
}

function open({ playerIds = ['A', 'B', 'C'], seed = 4, price = 60, ...changes } = {}) {
  const config = {
    board: [
      { type: 'start', id: 'home' },
      { type: 'empty', id: 'square' },
      { type: 'property', id: 'pier', groupId: 'blue', price, rent: 20 },
      { type: 'empty', id: 'park' },
    ],
    groups: ['blue'],
    startingCash: 100,
    auctionStep: 10,
    timers: { roll: null, purchase: null, payment: null, bid: 100 },
    ...changes,
  }
  return createGame(mode, { ...setup, seed, playerIds, preset: { config, editable: [] } }, 0)
}

function input(state, action) {
  const { actorId, id } = state.decision
  return { kind: 'player', actorId, expectedRevision: state.revision, decisionId: id, action }
}

function play(state, type) {
  const before = globalThis.structuredClone(state)
  const action = { type }
  const result = execute(mode, state, input(state, action), 10 + state.revision)
  assert.equal(result.ok, true, result.error?.code)
  assert.equal(result.state.revision, state.revision + 1)
  assert.deepEqual(state, before)
  if (type !== 'roll') {
    assert.equal(result.state.randomState, state.randomState)
  }
  return result
}

function decline(settings) {
  const opened = open(settings)
  assert.equal(opened.ok, true)
  return play(play(opened.state, 'roll').state, 'decline')
}

test('a disabled auction or no affordable opening bid leaves the title free', () => {
  for (const auctionStep of [0, -1, 0.1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(open({ auctionStep }), {
      ok: false,
      error: { code: 'invalid-config', field: 'auctionStep' },
    })
  }
  for (const auctionStep of [null, undefined, 10]) {
    const { state, events } = decline({ auctionStep, startingCash: 59, seed: 42, timers: null })
    assert.equal(state.properties.pier.ownerId, null)
    assert.equal(state.decision.actorId, 'B')
    assert.deepEqual(
      events.map((event) => event.type),
      [
        'purchase-declined',
        ...(auctionStep ? ['auction-started', 'auction-unsold'] : []),
        'turn-started',
      ]
    )
  }
})

test('a single bidder can withdraw or buy at the printed price, including the safe limit', () => {
  for (const price of [0, 60, Number.MAX_SAFE_INTEGER]) {
    const { state } = decline({ playerIds: ['A', 'B'], price, startingCash: price })
    assert.equal(state.decision.price, price)
    const noSale = play(state, 'withdraw')
    assert.equal(noSale.state.properties.pier.ownerId, null)
    assert.equal(noSale.events[1].type, 'auction-unsold')
    const sold = play(state, 'raise')
    assert.equal(sold.state.properties.pier.ownerId, 'B')
    assert.equal(sold.state.players[1].cash, 0)
    assert.equal(sold.state.decision.actorId, 'A')
    assert.deepEqual(sold.events[1], {
      type: 'property-purchased',
      playerId: 'B',
      propertyId: 'pier',
      price,
    })
  }
})

test('a raise can price out the challenger and the regular turn follows the origin seat', () => {
  const { state } = decline({ seed: 42, startingCash: 60 })
  const sold = play(state, 'raise').state
  assert.equal(sold.properties.pier.ownerId, 'B')
  assert.equal(sold.decision.type, 'roll')
  assert.equal(sold.turn.ownerId, 'B')
  assert.equal(sold.round, 1)
})

test('only the next bidder can commit and only the winner pays before the original bonus roll', () => {
  const { state } = decline()
  assert.equal(state.decision.actorId, 'B')
  assert.deepEqual(getPlayerView(mode, state, 'B').legalActions, [
    { type: 'raise' },
    { type: 'withdraw' },
  ])
  for (const viewer of ['A', 'C', null]) {
    assert.deepEqual(getPlayerView(mode, state, viewer).legalActions, [])
  }
  const forged = input(state, { type: 'raise', price: 1 })
  assert.deepEqual(execute(mode, state, forged, 20), {
    ok: false,
    error: { code: 'illegal-action' },
  })
  const first = play(state, 'raise').state
  assert.equal(first.decision.actorId, 'C')
  assert.equal(first.decision.price, 70)
  assert.equal(first.decision.highBidderId, 'B')
  const second = play(first, 'raise').state
  assert.equal(second.decision.actorId, 'B')
  assert.equal(second.decision.price, 80)
  assert.equal(second.properties.pier.ownerId, null)
  assert.deepEqual(second.players, state.players)
  assert.deepEqual(second.move, state.move)
  const sold = play(second, 'withdraw')
  assert.deepEqual(sold.events, [
    { type: 'bid-withdrawn', playerId: 'B', propertyId: 'pier' },
    { type: 'property-purchased', playerId: 'C', propertyId: 'pier', price: 70 },
    { type: 'bonus-roll-granted', playerId: 'A', consecutiveDoubles: 1 },
  ])
  assert.equal(sold.state.properties.pier.ownerId, 'C')
  assert.deepEqual(
    sold.state.players.map((player) => player.cash),
    [100, 100, 30]
  )
  assert.equal(sold.state.decision.actorId, 'A')
})

test('a restored timeout withdraws just one bidder and a pending turn skip does not block bids', () => {
  const { state } = decline({ playerIds: ['A', 'B', 'C', 'D', 'E'] })
  state.players[3].status = 'eliminated'
  state.players[4].skipNextTurn = true
  const raised = play(state, 'raise').state
  const restored = JSON.parse(JSON.stringify(raised))
  const { id: decisionId, deadlineMs } = restored.decision
  const expiry = { kind: 'expire', decisionId, deadlineMs }
  const timed = execute(mode, restored, expiry, deadlineMs)
  assert.equal(timed.ok, true)
  assert.deepEqual(timed, execute(mode, raised, expiry, deadlineMs))
  const next = timed.state
  assert.equal(next.decision.actorId, 'E')
  assert.equal(next.decision.deadlineMs, deadlineMs + 100)
  assert.equal(next.decision.price, 70)
  const view = getPlayerView(mode, next, null)
  assert.deepEqual(view.decision.withdrawnIds, ['C'])
  view.decision.withdrawnIds.length = 0
  assert.deepEqual(next.decision.withdrawnIds, ['C'])
  assert.deepEqual(execute(mode, next, expiry, deadlineMs), {
    ok: false,
    error: { code: 'stale-decision' },
  })
  const outbid = execute(mode, next, input(next, { type: 'raise' }), deadlineMs + 1).state
  assert.equal(outbid.decision.actorId, 'B')
  const winner = execute(mode, outbid, input(outbid, { type: 'withdraw' }), deadlineMs + 2).state
  assert.equal(winner.properties.pier.ownerId, 'E')
  assert.equal(winner.players[4].skipNextTurn, true)
})

test('invalid saved bids cannot change ownership or spend money', () => {
  const raised = play(decline().state, 'raise').state
  for (const changes of [
    { propertyId: 'home' },
    { price: 61 },
    { price: 60 },
    { highBidderId: 'A' },
    { highBidderId: 'C' },
    { highBidderId: null },
    { withdrawnIds: ['B'] },
    { withdrawnIds: ['unknown'] },
    { withdrawnIds: null },
  ]) {
    const state = { ...raised, decision: { ...raised.decision, ...changes } }
    assert.deepEqual(getPlayerView(mode, state, 'C').legalActions, [])
    assert.deepEqual(execute(mode, state, input(state, { type: 'withdraw' }), 20), {
      ok: false,
      error: { code: 'invalid-state' },
    })
  }
})
