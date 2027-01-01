import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { classicMode, classicPreset, configurableClassicPreset } from '@open-monopoly/game-modes'

function openHarbor(seed, startingCash = 200) {
  const setup = {
    matchId: 'harbor',
    playerIds: ['A', 'B'],
    seed,
    preset: configurableClassicPreset,
    overrides: { startingCash, startingOwnership: { kind: 'random-per-player', count: 2 } },
  }
  const opened = createGame(classicMode, setup, 1000)
  assert.equal(opened.ok, true)
  return opened.state
}

function actions(state) {
  return getPlayerView(classicMode, state, state.turn.ownerId).legalActions
}

function play(state, type, propertyId) {
  const { actorId, id } = state.decision
  const action = actions(state).find((a) => a.type === type && a.propertyId === propertyId)
  assert.ok(action, `Expected a legal ${type} action`)
  const input = {
    kind: 'player',
    actorId,
    expectedRevision: state.revision,
    decisionId: id,
    action,
  }
  const result = execute(classicMode, state, input, 2000 + state.revision)
  assert.equal(result.ok, true, result.error?.code)
  return result
}

test('selling an improvement funds a timed roll-based bill and preserves the bonus roll', () => {
  // A owns both green properties and rolls 2 + 2 onto B's arcade.
  const built = play(openHarbor(15018, 50), 'build', 'garden').state
  assert.equal(built.properties.garden.level, 1)
  assert.equal(built.players[0].cash, 10)
  const due = play(built, 'roll').state
  assert.deepEqual(due.move.dice, [2, 2])
  assert.equal(due.move.bonusRoll, true)
  assert.equal(due.bill.propertyId, 'arcade')
  assert.equal(due.bill.assessedAmount, 20)
  assert.equal(due.decision.deadlineMs, 62_001)
  const view = getPlayerView(classicMode, due, 'A')
  assert.equal(view.properties.garden.saleRefund, 20)
  assert.equal(view.properties.arcade.rent, 20)
  assert.ok(!view.legalActions.some((a) => a.type === 'pay'))

  const sold = play(JSON.parse(JSON.stringify(due)), 'sell-level', 'garden').state
  assert.equal(sold.players[0].cash, 30)
  assert.equal(sold.revision, due.revision + 1)
  assert.deepEqual(sold.bill, due.bill)
  assert.deepEqual(sold.decision, due.decision)
  assert.deepEqual(sold.move, due.move)
  assert.equal(sold.randomState, due.randomState)
  const timeout = {
    kind: 'expire',
    decisionId: due.decision.id,
    deadlineMs: due.decision.deadlineMs,
  }
  const expired = execute(classicMode, sold, timeout, timeout.deadlineMs)
  assert.equal(expired.ok, true)
  assert.equal(expired.state.result.winnerId, 'B')
  // The sale already refunded the level. Only the two mortgage advances remain.
  assert.deepEqual(expired.events[0], { type: 'assets-liquidated', playerId: 'A', amount: 50 })
  assert.deepEqual(
    expired.state.players.map((player) => player.cash),
    [60, 70]
  )

  const paid = play(sold, 'pay')
  assert.deepEqual(execute(classicMode, paid.state, timeout, timeout.deadlineMs), {
    ok: false,
    error: { code: 'stale-decision' },
  })
  assert.deepEqual(
    paid.events.map((event) => event.type),
    ['bill-paid', 'bonus-roll-granted']
  )
  assert.deepEqual(
    paid.state.players.map((player) => player.cash),
    [10, 70]
  )
  assert.equal(paid.state.bill, null)
  assert.equal(paid.state.decision.actorId, 'A')
  assert.equal(paid.state.decision.type, 'roll')
})

test('a mortgage blocks building but keeps the full-set bonus on the other property', () => {
  // A owns both green properties. A visits garden and B visits park.
  const opened = openHarbor(235)
  const pledged = play(opened, 'mortgage', 'garden').state
  assert.equal(pledged.properties.garden.ownerId, 'A')
  assert.equal(pledged.players[0].cash, 220)
  const { garden, park } = getPlayerView(classicMode, pledged, null).properties
  assert.equal(garden.rent, 0)
  assert.equal(garden.redemptionCost, 22)
  assert.equal(park.rent, 30)
  assert.ok(!actions(pledged).some((a) => a.type === 'build'))
  const paidOff = play(pledged, 'redeem', 'garden').state
  assert.equal(paidOff.players[0].cash, 198)
  const improved = play(paidOff, 'build', 'park').state

  const visit = (state) => play(play(state, 'roll').state, 'roll').state
  assert.equal(visit(pledged).bill.assessedAmount, 30)
  assert.equal(visit(improved).bill.assessedAmount, 60)
  assert.equal(visit(play(opened, 'mortgage', 'park').state).bill, null)
})

test('a purchase can be funded through a sale and mortgage without reopening the offer', () => {
  const built = play(openHarbor(103, 160), 'build', 'garden').state
  const offer = play(built, 'roll').state
  assert.equal(offer.decision.propertyId, 'lighthouse')
  assert.equal(offer.decision.price, 160)
  assert.ok(!actions(offer).some((a) => a.type === 'buy'))
  const sold = play(offer, 'sell-level', 'garden').state
  const funded = play(sold, 'mortgage', 'garden').state
  assert.deepEqual(funded.decision, offer.decision)
  const bought = play(funded, 'buy').state
  assert.equal(bought.properties.lighthouse.ownerId, 'A')
  assert.equal(bought.players[0].cash, 0)
})

test('only the roll decision permits building and redeeming', () => {
  for (const [seed, type] of [
    [103, 'purchase'],
    [15018, 'payment'],
  ]) {
    const pending = play(openHarbor(seed), 'roll').state
    assert.equal(pending.decision.type, type)
    assert.ok(!actions(pending).some((a) => a.type === 'build'))
    const pledged = play(pending, 'mortgage', 'garden').state
    assert.ok(!actions(pledged).some((a) => a.type === 'redeem'))
    assert.deepEqual(pledged.decision, pending.decision)
    assert.deepEqual(pledged.bill, pending.bill)
  }
})

test('blue properties use the number of titles held by their owner', () => {
  const opened = openHarbor(42)
  assert.equal(opened.properties.marina.ownerId, 'B')
  assert.equal(opened.properties.lighthouse.ownerId, 'B')
  const visit = play(opened, 'roll').state
  assert.equal(visit.bill.propertyId, 'lighthouse')
  assert.equal(visit.bill.assessedAmount, 80)
})

test('a mortgage expires at the start of its due round', () => {
  const setup = { matchId: 'park', playerIds: ['A', 'B'], seed: 205, preset: classicPreset }
  const opened = createGame(classicMode, setup, 1000)
  assert.equal(opened.ok, true)
  const bought = play(play(opened.state, 'roll').state, 'buy').state
  let state = play(bought, 'mortgage', 'park').state
  assert.equal(state.properties.park.mortgageExpiryRound, 4)
  // Starting with A's bonus roll, six rolls without doubles reach round four.
  for (let i = 0; i < 5; i++) {
    state = play(state, 'roll').state
    assert.equal(state.properties.park.ownerId, 'A')
  }
  const expired = play(state, 'roll')
  assert.equal(expired.state.round, 4)
  assert.equal(expired.state.properties.park.ownerId, null)
  assert.deepEqual(expired.events.slice(-2), [
    { type: 'mortgage-expired', playerId: 'A', propertyId: 'park', round: 4 },
    { type: 'turn-started', playerId: 'A', round: 4 },
  ])
})
