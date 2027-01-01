import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { classicMode, configurableClassicPreset } from '@open-monopoly/game-modes'

const setup = {
  matchId: 'interruptions',
  playerIds: ['A', 'B', 'C'],
  seed: 1316,
  preset: configurableClassicPreset,
}
const terms = {
  give: { cash: 100, propertyIds: [] },
  receive: { cash: 0, propertyIds: ['market'] },
}
const offer = { type: 'offer-trade', recipientId: 'C', ...terms }
const parties = { proposerId: 'A', recipientId: 'C' }

function command(state, action) {
  const { actorId, id } = state.decision
  return { kind: 'player', actorId, decisionId: id, expectedRevision: state.revision, action }
}

function expiry({ decision }) {
  return { kind: 'expire', decisionId: decision.id, deadlineMs: decision.deadlineMs }
}

function advance(state, input, nowMs, events) {
  const result = execute(classicMode, state, input, nowMs)
  assert.equal(result.ok, true, result.error?.code)
  assert.equal(result.state.revision, state.revision + 1)
  assert.deepEqual(result.events, events)
  return result.state
}

function reject(state, input, nowMs, code) {
  const before = globalThis.structuredClone(state)
  assert.deepEqual(execute(classicMode, state, input, nowMs), { ok: false, error: { code } })
  assert.deepEqual(state, before)
}

function checkTurn(state, decision, actorId, balances, bill = null) {
  assert.equal(state.turn.ownerId, 'A')
  assert.equal(state.decision.type, decision)
  assert.equal(state.decision.actorId, actorId)
  assert.deepEqual(
    state.players.map((p) => p.cash),
    balances
  )
  assert.deepEqual(state.bill, bill)
  if (decision === 'payment') {
    assert.equal(state.decision.billId, bill.id)
  }
}

function openPayment(timed) {
  // The deal gives A both green titles, B the arcade and C the market.
  const preset = globalThis.structuredClone(configurableClassicPreset)
  const { config } = preset
  config.startingCash = 1500
  config.startingOwnership = { kind: 'random-per-player', count: 2 }
  config.lapIncome = 0
  config.board.find((cell) => cell.id === 'garden').rent.buildCost = 1200
  config.board.find((cell) => cell.id === 'arcade').rent.multiplier = 200
  if (!timed) {
    config.timers = null
  }
  const opened = createGame(classicMode, { ...setup, preset }, 0)
  assert.equal(opened.ok, true)
  const build = command(opened.state, { type: 'build', propertyId: 'garden' })
  const built = advance(opened.state, build, 1000, [
    { type: 'level-built', playerId: 'A', propertyId: 'garden', amount: 1200, level: 1 },
  ])
  checkTurn(built, 'roll', 'A', [300, 1500, 1500])
  const bill = {
    id: 'bill-2',
    reason: 'rent',
    propertyId: 'arcade',
    debtorId: 'A',
    creditorId: 'B',
    assessedAmount: 800,
  }
  const due = advance(built, command(built, { type: 'roll' }), 2000, [
    { type: 'dice-rolled', playerId: 'A', dice: [2, 2] },
    {
      type: 'moved',
      playerId: 'A',
      direction: 'forward',
      from: 'start',
      passed: ['garden', 'park', 'market'],
      to: 'arcade',
    },
    { type: 'bill-opened', bill },
  ])
  checkTurn(due, 'payment', 'A', [300, 1500, 1500], bill)
  assert.equal(due.move.bonusRoll, true)
  assert.equal(due.decision.deadlineMs, timed ? 62_000 : null)
  return due
}

for (const variant of ['rejection', 'offer timeout', 'no timers', 'wrong payer']) {
  test(`a saved trade interrupts a rent bill and preserves the bonus roll: ${variant}`, () => {
    const timed = variant !== 'no timers'
    const due = openPayment(timed)
    const trade = advance(due, command(due, offer), 3000, [{ type: 'trade-offered', ...parties }])
    checkTurn(trade, 'trade', 'C', [300, 1500, 1500], due.bill)
    assert.equal(trade.decision.deadlineMs, timed ? 33_000 : null)
    for (const viewer of ['A', 'B', 'C', null, 'unknown']) {
      const view = getPlayerView(classicMode, trade, viewer)
      if (viewer === 'A' || viewer === 'C') {
        assert.deepEqual(view.trade, terms)
      } else {
        assert.equal('trade' in view, false)
      }
      assert.deepEqual(
        view.legalActions.map((a) => a.type).sort(),
        viewer === 'C' ? ['accept', 'reject'] : []
      )
    }

    const restored = JSON.parse(JSON.stringify(trade))
    assert.equal(restored.decision.deadlineMs, trade.decision.deadlineMs)
    const timeout = variant === 'offer timeout'
    const reply = timeout ? expiry(trade) : command(trade, { type: 'reject' })
    const nowMs = timeout ? 33_000 : 4000
    const response = [{ type: 'trade-rejected', ...parties }]
    const resumed = advance(restored, reply, nowMs, response)
    assert.deepEqual(resumed, advance(trade, reply, nowMs, response))
    checkTurn(resumed, 'payment', 'A', [300, 1500, 1500], due.bill)
    assert.deepEqual(resumed.properties, due.properties)
    assert.notEqual(resumed.decision.id, due.decision.id)
    assert.equal(resumed.decision.deadlineMs, timed ? nowMs + 60_000 : null)
    if (timed) {
      reject(resumed, expiry(trade), 33_001, 'stale-decision')
    }

    const sale = command(resumed, { type: 'sell-level', propertyId: 'garden' })
    const sold = advance(resumed, sale, 34_000, [
      { type: 'level-sold', playerId: 'A', propertyId: 'garden', amount: 600, level: 0 },
    ])
    checkTurn(sold, 'payment', 'A', [900, 1500, 1500], due.bill)
    assert.deepEqual(sold.decision, resumed.decision)
    const payment = command(sold, { type: 'pay' })
    if (variant === 'wrong payer') {
      reject(sold, { ...payment, actorId: 'B' }, 34_001, 'wrong-actor')
    }
    const paid = advance(sold, payment, 35_000, [
      {
        type: 'bill-paid',
        billId: due.bill.id,
        propertyId: 'arcade',
        debtorId: 'A',
        creditorId: 'B',
        assessedAmount: 800,
        paidAmount: 800,
        creditedAmount: 800,
      },
      { type: 'bonus-roll-granted', playerId: 'A', consecutiveDoubles: 1 },
    ])
    checkTurn(paid, 'roll', 'A', [100, 2300, 1500])
    reject(paid, payment, 35_001, 'stale-revision')
    reject(paid, { ...payment, expectedRevision: paid.revision }, 35_001, 'stale-decision')
  })
}

test('only acceptance transfers the title and cash, then the proposer can roll again', () => {
  const overrides = { startingOwnership: { kind: 'random-per-player', count: 2 }, tradeLimit: 1 }
  const opened = createGame(classicMode, { ...setup, overrides }, 0)
  assert.equal(opened.ok, true)
  const { state } = opened
  const options = getPlayerView(classicMode, state, 'A').legalActions
  const option = options.find((a) => a.type === 'offer-trade' && a.recipientId === 'C')
  assert.deepEqual(option.receivePropertyIds, ['market', 'pier'])
  const invalid = { ...offer, receive: { cash: 0, propertyIds: ['market', 'arcade'] } }
  reject(state, command(state, invalid), 500, 'invalid-target')
  const proposed = advance(state, command(state, offer), 1000, [
    { type: 'trade-offered', ...parties },
  ])
  checkTurn(proposed, 'trade', 'C', [200, 200, 200])
  assert.equal(proposed.properties.market.ownerId, 'C')
  const accepted = advance(proposed, command(proposed, { type: 'accept' }), 2000, [
    { type: 'trade-accepted', ...parties },
  ])
  checkTurn(accepted, 'roll', 'A', [100, 200, 300])
  assert.equal(accepted.properties.market.ownerId, 'A')
  assert.notEqual(accepted.decision.id, state.decision.id)
  assert.equal(accepted.decision.deadlineMs, 32_000)
  const actions = getPlayerView(classicMode, accepted, 'A').legalActions
  assert.ok(actions.some((a) => a.type === 'roll'))
  assert.ok(!actions.some((a) => a.type === 'offer-trade'))
})

test('a bid timeout withdraws the challenger and settles before the bonus roll', () => {
  const opened = createGame(
    classicMode,
    { ...setup, seed: 4, overrides: { boardId: 'classic' } },
    0
  )
  assert.equal(opened.ok, true)
  const rolled = execute(classicMode, opened.state, command(opened.state, { type: 'roll' }), 1000)
  assert.equal(rolled.ok, true)
  const bid = advance(rolled.state, expiry(rolled.state), 16_000, [
    { type: 'purchase-declined', propertyId: 'park', playerId: 'A', price: 60 },
    { type: 'auction-started', propertyId: 'park', price: 60 },
  ])
  checkTurn(bid, 'bid', 'B', [200, 200, 200])
  const raised = advance(bid, command(bid, { type: 'raise' }), 17_000, [
    { type: 'bid-raised', propertyId: 'park', playerId: 'B', price: 60 },
  ])
  checkTurn(raised, 'bid', 'C', [200, 200, 200])
  assert.equal(raised.properties.park.ownerId, null)
  assert.equal(raised.decision.highBidderId, 'B')
  assert.equal(raised.decision.price, 70)
  assert.equal(raised.decision.deadlineMs, 32_000)
  const settled = advance(raised, expiry(raised), 32_000, [
    { type: 'bid-withdrawn', playerId: 'C', propertyId: 'park' },
    { type: 'property-purchased', playerId: 'B', propertyId: 'park', price: 60 },
    { type: 'bonus-roll-granted', playerId: 'A', consecutiveDoubles: 1 },
  ])
  checkTurn(settled, 'roll', 'A', [200, 140, 200])
  assert.equal(settled.properties.park.ownerId, 'B')
  assert.equal(settled.decision.deadlineMs, 62_000)
})

test('buying another blue title from the creditor changes future rent but preserves the bill', () => {
  const match = {
    ...setup,
    playerIds: ['A', 'B'],
    seed: 42,
    overrides: { startingOwnership: { kind: 'random-per-player', count: 2 } },
  }
  const { state } = createGame(classicMode, match, 0)
  const due = execute(classicMode, state, command(state, { type: 'roll' }), 1000).state
  assert.equal(due.bill.propertyId, 'lighthouse')
  assert.equal(due.bill.assessedAmount, 80)
  const transfer = {
    type: 'offer-trade',
    recipientId: 'B',
    give: { cash: 20, propertyIds: [] },
    receive: { cash: 0, propertyIds: ['marina'] },
  }
  const pending = advance(due, command(due, transfer), 2000, [
    { type: 'trade-offered', proposerId: 'A', recipientId: 'B' },
  ])
  const accepted = advance(pending, command(pending, { type: 'accept' }), 3000, [
    { type: 'trade-accepted', proposerId: 'A', recipientId: 'B' },
  ])
  checkTurn(accepted, 'payment', 'A', [180, 220], due.bill)
  const view = getPlayerView(classicMode, accepted, 'A')
  assert.equal(view.properties.marina.ownerId, 'A')
  assert.equal(view.properties.lighthouse.rent, 40)
  const paid = execute(classicMode, accepted, command(accepted, { type: 'pay' }), 4000)
  assert.equal(paid.events[0].paidAmount, 80)
  assert.deepEqual(
    paid.state.players.map((player) => player.cash),
    [100, 300]
  )
})
