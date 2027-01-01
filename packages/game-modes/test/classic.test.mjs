import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { classicMode, classicPreset } from '@open-monopoly/game-modes'

const setup = { matchId: 'classic-1', playerIds: ['A', 'B'], seed: 42, preset: classicPreset }
const rollActions = [{ type: 'roll' }, { type: 'surrender' }]
const lapIncome = { type: 'cash-credited', playerId: 'A', reason: 'lap-income', amount: 10 }
const landingBonus = {
  type: 'cash-credited',
  playerId: 'A',
  reason: 'start-landing-bonus',
  amount: 5,
}

function playerInput(view, type = 'roll') {
  const action = view.legalActions.find((action) => action.type === type)
  assert.ok(action, `Expected a legal ${type} action`)
  return {
    kind: 'player',
    actorId: view.decision.actorId,
    expectedRevision: view.revision,
    decisionId: view.decision.id,
    action,
  }
}

function firstRoll(mode, settings) {
  const opened = createGame(mode, settings, 1000)
  assert.equal(opened.ok, true)
  const view = getPlayerView(mode, opened.state, 'A')
  const rolled = execute(mode, opened.state, playerInput(view), 2000)
  assert.equal(rolled.ok, true)
  assert.deepEqual(rolled.state.players[1], opened.state.players[1])
  return rolled
}

test('only A can roll and decline the purchase, then B withdraws and takes the turn', () => {
  const opened = createGame(classicMode, setup, 1000)
  assert.equal(opened.ok, true)
  assert.equal(opened.state.modeId, 'classic')
  assert.equal(opened.state.modeVersion, 8)
  const view = getPlayerView(classicMode, opened.state, 'A')
  assert.deepEqual(view.legalActions, rollActions)
  assert.deepEqual(getPlayerView(classicMode, opened.state, 'B').legalActions, [])
  const input = playerInput(view)

  const saved = JSON.stringify(opened.state)
  const rejected = execute(classicMode, opened.state, { ...input, actorId: 'B' }, 1500)
  assert.deepEqual(rejected, { ok: false, error: { code: 'wrong-actor' } })
  const rolled = execute(classicMode, opened.state, input, 2000)
  assert.equal(rolled.ok, true)
  assert.deepEqual(rolled, execute(classicMode, JSON.parse(saved), input, 2000))
  assert.deepEqual(rolled.events, [
    { type: 'dice-rolled', playerId: 'A', dice: [1, 5] },
    {
      type: 'moved',
      playerId: 'A',
      direction: 'forward',
      from: 'start',
      passed: ['square', 'park', 'bridge', 'start', 'square'],
      to: 'park',
    },
    lapIncome,
    { type: 'purchase-offered', playerId: 'A', propertyId: 'park', price: 60 },
  ])

  const offer = getPlayerView(classicMode, rolled.state, 'A')
  assert.equal(offer.revision, view.revision + 1)
  assert.equal(offer.decision.type, 'purchase')
  assert.equal(offer.decision.propertyId, 'park')
  assert.equal(offer.decision.price, 60)
  assert.deepEqual(offer.legalActions, [
    { type: 'buy' },
    { type: 'decline' },
    { type: 'surrender' },
  ])
  assert.deepEqual(getPlayerView(classicMode, rolled.state, 'B').legalActions, [])
  const declined = execute(classicMode, rolled.state, playerInput(offer, 'decline'), 3000)
  assert.equal(declined.ok, true)
  assert.deepEqual(
    declined.events.map((event) => event.type),
    ['purchase-declined', 'auction-started']
  )
  const bid = getPlayerView(classicMode, declined.state, 'B')
  assert.equal(bid.revision, offer.revision + 1)
  assert.equal(bid.decision.type, 'bid')
  assert.equal(bid.decision.actorId, 'B')
  assert.equal(bid.decision.price, 60)
  assert.equal(bid.turn.ownerId, 'A')
  const withdrawn = execute(classicMode, declined.state, playerInput(bid, 'withdraw'), 4000)
  assert.equal(withdrawn.ok, true)
  assert.deepEqual(withdrawn.events, [
    { type: 'bid-withdrawn', playerId: 'B', propertyId: 'park' },
    { type: 'auction-unsold', propertyId: 'park' },
    { type: 'turn-started', playerId: 'B', round: 1 },
  ])
  const next = getPlayerView(classicMode, withdrawn.state, 'B')
  assert.equal(next.revision, bid.revision + 1)
  assert.equal(next.properties.park.ownerId, null)
  assert.deepEqual(next.players, [
    { id: 'A', status: 'active', cash: 110, position: 'park', skipNextTurn: false },
    { id: 'B', status: 'active', cash: 100, position: 'start', skipNextTurn: false },
  ])
  assert.equal(next.turn.ownerId, 'B')
  assert.equal(next.decision.actorId, 'B')
  assert.deepEqual(next.legalActions, rollActions)
  assert.deepEqual(getPlayerView(classicMode, withdrawn.state, 'A').legalActions, [])
})

function assertRejected(state, input, code) {
  const saved = JSON.parse(JSON.stringify(state))
  const result = execute(classicMode, state, input, 1000 * (state.revision + 1))
  assert.deepEqual(result, { ok: false, error: { code } })
  assert.deepEqual(state, saved)
}

function balances({ players }) {
  return players.map((player) => player.cash)
}

test('A buys park, B pays the saved bill exactly once and later surrenders', () => {
  // Both players roll six, then A rolls eight and returns to their own property.
  const rolled = firstRoll(classicMode, { ...setup, seed: 204 })
  const offer = getPlayerView(classicMode, rolled.state, 'A')
  assert.equal(offer.revision, 1)
  const buy = playerInput(offer, 'buy')
  const bought = execute(classicMode, rolled.state, buy, 3000)
  assert.equal(bought.ok, true)
  assert.deepEqual(bought.events, [
    { type: 'property-purchased', playerId: 'A', propertyId: 'park', price: 60 },
    { type: 'turn-started', playerId: 'B', round: 1 },
  ])
  const visitor = getPlayerView(classicMode, bought.state, 'B')
  assert.equal(visitor.revision, 2)
  assert.equal(visitor.properties.park.ownerId, 'A')
  assert.deepEqual(balances(visitor), [50, 100])
  assertRejected(bought.state, buy, 'stale-revision')

  const landed = execute(classicMode, bought.state, playerInput(visitor), 4000)
  assert.equal(landed.ok, true)
  const restored = JSON.parse(JSON.stringify(landed.state))
  const payment = getPlayerView(classicMode, restored, 'B')
  assert.equal(payment.revision, 3)
  assert.equal(payment.decision.type, 'payment')
  assert.deepEqual(payment.legalActions, [{ type: 'pay' }, { type: 'surrender' }])
  assert.deepEqual(payment.bill, {
    id: payment.decision.billId,
    debtorId: 'B',
    creditorId: 'A',
    propertyId: 'park',
    reason: 'rent',
    assessedAmount: 15,
  })
  assert.deepEqual(landed.events.at(-1), { type: 'bill-opened', bill: payment.bill })
  assert.deepEqual(balances(payment), [50, 110])
  const pay = playerInput(payment, 'pay')
  assertRejected(restored, { ...pay, actorId: 'A' }, 'wrong-actor')
  const paid = execute(classicMode, restored, pay, 5000)
  assert.equal(paid.ok, true)
  assert.deepEqual(paid, execute(classicMode, landed.state, pay, 5000))
  assert.deepEqual(paid.events, [
    {
      type: 'bill-paid',
      billId: payment.bill.id,
      debtorId: 'B',
      creditorId: 'A',
      propertyId: 'park',
      assessedAmount: 15,
      paidAmount: 15,
      creditedAmount: 15,
    },
    { type: 'turn-started', playerId: 'A', round: 2 },
  ])
  assert.equal(paid.state.revision, 4)
  assert.equal(paid.state.bill, null)
  assert.deepEqual(balances(paid.state), [65, 95])
  assertRejected(paid.state, pay, 'stale-revision')
  assertRejected(paid.state, { ...pay, expectedRevision: 4 }, 'stale-decision')

  const owner = getPlayerView(classicMode, paid.state, 'A')
  const returned = execute(classicMode, paid.state, playerInput(owner), 6000)
  assert.equal(returned.ok, true)
  assert.equal(returned.state.revision, 5)
  assert.equal(returned.state.players[0].position, 'park')
  assert.equal(returned.state.bill, null)
  const last = getPlayerView(classicMode, returned.state, 'B')
  const surrender = playerInput(last, 'surrender')
  const finished = execute(classicMode, returned.state, surrender, 7000)
  assert.equal(finished.ok, true)
  assert.deepEqual(finished.events, [
    { type: 'player-eliminated', playerId: 'B' },
    { type: 'game-finished', winnerId: 'A' },
  ])
  const spectator = getPlayerView(classicMode, finished.state, null)
  assert.equal(spectator.revision, 6)
  assert.equal(spectator.status, 'finished')
  assert.deepEqual(balances(spectator), [85, 95])
  assert.equal(spectator.properties.park.ownerId, 'A')
  assert.deepEqual(spectator.result, { winnerId: 'A' })
  assert.equal(spectator.turn, null)
  assert.equal(spectator.decision, null)
  assert.deepEqual(spectator.legalActions, [])
  assertRejected(finished.state, surrender, 'finished')
})

test('an unaffordable purchase leaves the offer open with no debit', () => {
  const preset = JSON.parse(JSON.stringify(classicPreset))
  preset.config.startingCash = 0
  const { state } = firstRoll(classicMode, { ...setup, preset })
  const view = getPlayerView(classicMode, state, 'A')
  assert.deepEqual(view.legalActions, [{ type: 'decline' }, { type: 'surrender' }])
  const decline = playerInput(view, 'decline')
  assertRejected(state, { ...decline, action: { type: 'buy' } }, 'insufficient-funds')
})

test('zero rent skips payment and a third seat can surrender without ending the match', () => {
  const preset = JSON.parse(JSON.stringify(classicPreset))
  preset.config.board[2].rent = 0
  const { state } = firstRoll(classicMode, {
    ...setup,
    preset,
    seed: 204,
    playerIds: ['A', 'B', 'C'],
  })
  const buy = playerInput(getPlayerView(classicMode, state, 'A'), 'buy')
  const bought = execute(classicMode, state, buy, 3000)
  assert.equal(bought.ok, true)
  const roll = playerInput(getPlayerView(classicMode, bought.state, 'B'))
  const visited = execute(classicMode, bought.state, roll, 4000)
  assert.equal(visited.ok, true)
  assert.equal(visited.state.players[1].position, 'park')
  assert.equal(visited.state.bill, null)
  assert.deepEqual(balances(visited.state), [50, 110, 100])
  const surrender = playerInput(getPlayerView(classicMode, visited.state, 'C'), 'surrender')
  const continued = execute(classicMode, visited.state, surrender, 5000)
  assert.equal(continued.ok, true)
  assert.equal(continued.state.status, 'playing')
  assert.equal(continued.state.decision.actorId, 'A')
  assert.equal(continued.state.players[2].status, 'eliminated')
})

test('A collects rewards before each bonus roll and hands off to B after three doubles', () => {
  const opened = createGame(classicMode, { ...setup, seed: 144 }, 1000)
  assert.equal(opened.ok, true)
  let state = opened.state
  const decisions = new Set([state.decision.id])

  for (let streak = 1; streak <= 3; streak++) {
    const view = getPlayerView(classicMode, state, 'A')
    assert.deepEqual(view.legalActions, rollActions)
    assert.deepEqual(getPlayerView(classicMode, state, 'B').legalActions, [])
    const rolled = execute(classicMode, state, playerInput(view), 1000 + streak)
    assert.equal(rolled.ok, true)
    assert.deepEqual(rolled.events[0], { type: 'dice-rolled', playerId: 'A', dice: [4, 4] })
    assert.equal(rolled.events[1].to, 'start')
    assert.deepEqual(rolled.events.slice(2), [
      lapIncome,
      lapIncome,
      landingBonus,
      { type: 'bonus-roll-granted', playerId: 'A', consecutiveDoubles: streak },
    ])
    state = JSON.parse(JSON.stringify(rolled.state))
    assert.equal(state.revision, streak)
    assert.equal(state.round, 1)
    assert.equal(state.turn.ownerId, 'A')
    assert.equal(state.turn.consecutiveDoubles, streak)
    assert.equal(state.decision.actorId, 'A')
    assert.equal(state.players[0].cash, 100 + 25 * streak)
    decisions.add(state.decision.id)
  }

  const view = getPlayerView(classicMode, state, 'A')
  assert.equal(view.turn.consecutiveDoubles, 3)
  const rolled = execute(classicMode, state, playerInput(view), 2000)
  assert.equal(rolled.ok, true)
  assert.deepEqual(rolled.events[0].dice, [2, 1])
  assert.deepEqual(rolled.events.at(-1), { type: 'turn-started', playerId: 'B', round: 1 })
  const next = getPlayerView(classicMode, rolled.state, 'B')
  assert.equal(next.revision, 4)
  assert.equal(next.turn.ownerId, 'B')
  assert.equal(next.turn.consecutiveDoubles, 0)
  assert.deepEqual(next.legalActions, rollActions)
  assert.equal(next.players[0].cash, 175)
  assert.equal(next.players[1].cash, 100)
  decisions.add(next.decision.id)
  assert.equal(decisions.size, 5)
})

for (const [seed, dice, destination, credits, cash] of [
  [21, [1, 2], 'bridge', [], 100],
  [40, [1, 3], 'start', [lapIncome, landingBonus], 115],
  [0, [5, 4], 'square', [lapIncome, lapIncome], 120],
  [2, [2, 6], 'start', [lapIncome, lapIncome, landingBonus], 125],
]) {
  test(`rolling ${dice.join(' + ')} leaves A on ${destination} with ${cash} cash`, () => {
    const rolled = firstRoll(classicMode, { ...setup, seed })
    assert.deepEqual(rolled.events[0], { type: 'dice-rolled', playerId: 'A', dice })
    assert.equal(rolled.events[1].type, 'moved')
    assert.equal(rolled.events[1].to, destination)
    assert.deepEqual(rolled.events.slice(2), [
      ...credits,
      { type: 'turn-started', playerId: 'B', round: 1 },
    ])
    assert.equal(rolled.state.revision, 1)
    assert.equal(rolled.state.players[0].cash, cash)
  })
}

test('a saved match keeps its own lap income and start cell reward', () => {
  const preset = JSON.parse(JSON.stringify(classicPreset))
  preset.config.lapIncome = 100
  preset.config.board[0].config.landingReward = 50
  const opened = createGame(classicMode, { ...setup, seed: 40, preset }, 1000)
  assert.equal(opened.ok, true)
  preset.config.lapIncome = 0
  preset.config.board[0].config.landingReward = 0

  const restored = JSON.parse(JSON.stringify(opened.state))
  const view = getPlayerView(classicMode, restored, 'A')
  assert.equal(view.board[0].config.landingReward, 50)
  view.board[0].config.landingReward = 1
  const rolled = execute(classicMode, restored, playerInput(view), 2000)
  assert.equal(rolled.ok, true)
  assert.deepEqual(rolled.events.slice(2, -1), [
    { ...lapIncome, amount: 100 },
    { ...landingBonus, amount: 50 },
  ])
  assert.equal(rolled.state.players[0].cash, 250)
})

test('a backward roll onto start earns only the landing reward', () => {
  const reverse = { ...classicMode, id: 'reverse', rollDirection: 'backward' }
  const rolled = firstRoll(reverse, { ...setup, seed: 40 })
  assert.deepEqual(rolled.events.slice(2, -1), [landingBonus])
  assert.equal(rolled.state.players[0].cash, 105)
})

test('lap income and landing rewards can still be disabled independently', () => {
  for (const [income, reward, expected] of [
    [0, 5, [landingBonus]],
    [10, 0, [lapIncome]],
    [0, 0, []],
  ]) {
    const preset = JSON.parse(JSON.stringify(classicPreset))
    preset.config.lapIncome = income
    preset.config.board[0].config.landingReward = reward
    const rolled = firstRoll(classicMode, { ...setup, seed: 40, preset })
    assert.deepEqual(rolled.events.slice(2, -1), expected)
    assert.equal(rolled.state.players[0].cash, 100 + income + reward)
  }
})

test('a transfer to start pays only the landing reward when arrival resolves', () => {
  for (const resolveLanding of [true, false]) {
    const preset = JSON.parse(JSON.stringify(classicPreset))
    preset.config.board.push(
      { id: 'pier', type: 'empty' },
      { id: 'ferry', type: 'transfer', targetId: 'start', resolveLanding }
    )
    const rolled = firstRoll(classicMode, { ...setup, seed: 3, preset })
    assert.equal(rolled.state.players[0].position, 'start')
    assert.deepEqual(rolled.events.slice(3, -1), resolveLanding ? [landingBonus] : [])
    assert.equal(rolled.state.players[0].cash, resolveLanding ? 105 : 100)
  }
})

test('classic start rewards must be nonnegative safe integers', () => {
  for (const amount of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, '5', null]) {
    const preset = JSON.parse(JSON.stringify(classicPreset))
    preset.config.board[0].config.landingReward = amount
    assert.deepEqual(createGame(classicMode, { ...setup, preset }, 1000), {
      ok: false,
      error: { code: 'invalid-config', field: 'board' },
    })
  }
})

test('classic version 8 refuses a version 7 snapshot', () => {
  const { state } = createGame(classicMode, setup, 1000)
  const previous = { ...state, modeVersion: 7 }
  const input = playerInput(getPlayerView(classicMode, state, 'A'))
  assert.throws(() => getPlayerView(classicMode, previous, 'A'), /wrong-mode/)
  assert.deepEqual(execute(classicMode, previous, input, 2000), {
    ok: false,
    error: { code: 'wrong-mode' },
  })
})

test('a legacy top-level bonus cannot silently override the start cell', () => {
  const preset = JSON.parse(JSON.stringify(classicPreset))
  preset.config.startLandingBonus = 50
  assert.deepEqual(createGame(classicMode, { ...setup, preset }, 1000), {
    ok: false,
    error: { code: 'invalid-config', field: 'preset' },
  })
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
