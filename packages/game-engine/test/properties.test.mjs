import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { setup } from './first-turn.ts'

const mode = {
  id: 'properties',
  version: 1,
  canManageProperty: () => true,
  canSurrender: () => true,
  onProperty({ actorId, ownerId, rent }) {
    return ownerId !== actorId && rent > 0 ? 'rent' : 'finish'
  },
}
const level = { kind: 'level', amounts: [5, 35, 75], fullSetRent: 10, buildCost: 21 }
const count = { kind: 'ownership-count', amounts: [30, 90] }
const mortgage = { advancePercent: 50, redemptionPercent: 55, durationRounds: 3 }
const board = [
  { id: 'home', type: 'start' },
  { id: 'grove', type: 'property', groupId: 'green', price: 21, rent: level },
  { id: 'park', type: 'property', groupId: 'green', price: 21, rent: level },
  { id: 'pier', type: 'property', groupId: 'blue', price: 21, rent: level },
  { id: 'west', type: 'property', groupId: 'rail', price: 21, rent: count },
  { id: 'east', type: 'property', groupId: 'rail', price: 21, rent: count },
  {
    id: 'mill',
    type: 'property',
    groupId: 'power',
    price: 21,
    rent: { kind: 'roll', multiplier: 7 },
  },
]

function open(seed = 136, changes = {}, rules = mode) {
  const config = {
    board,
    groups: ['green', 'blue', 'rail', 'power'],
    startingCash: 100,
    startingOwnership: { kind: 'random-per-player', count: 3 },
    mortgage,
    saleRefundPercent: 50,
    ...changes,
  }
  return createGame(rules, { ...setup, seed, preset: { config, editable: [] } }, 0)
}

function command(state, action) {
  const { actorId, id } = state.decision
  return { kind: 'player', actorId, expectedRevision: state.revision, decisionId: id, action }
}

function play(state, type, propertyId) {
  const action = propertyId ? { type, propertyId } : { type }
  const view = getPlayerView(mode, state, state.decision.actorId)
  assert.ok(view.legalActions.some((a) => a.type === type && a.propertyId === propertyId))
  const before = globalThis.structuredClone(state)
  const result = execute(mode, state, command(state, action), 1000)
  assert.equal(result.ok, true, result.error?.code)
  assert.deepEqual(state, before)
  assert.equal(result.state.revision, state.revision + 1)
  if (propertyId) {
    assert.deepEqual(result.state.decision, state.decision)
    assert.equal(result.state.randomState, state.randomState)
  }
  return result.state
}

function reject(state, action, code, rules = mode) {
  const before = globalThis.structuredClone(state)
  const view = getPlayerView(rules, state, state.decision.actorId)
  assert.ok(
    !view.legalActions.some((a) => a.type === action.type && a.propertyId === action.propertyId)
  )
  const result = execute(rules, state, command(state, action), 1000)
  assert.deepEqual(result, { ok: false, error: { code } })
  assert.deepEqual(state, before)
}

test('setup rejects incomplete tariffs, unsafe rents and invalid property terms', () => {
  for (const rent of [
    { ...level, amounts: [1] },
    { ...level, amounts: [1, -1] },
    { ...level, buildCost: 1.5 },
    { ...level, fullSetRent: -1 },
    { ...count, amounts: [10] },
    { ...count, amounts: [10, 20, 30] },
    { kind: 'roll', multiplier: Number.MAX_SAFE_INTEGER },
    { kind: 'unknown' },
  ]) {
    const invalid = board.with(1, { ...board[1], rent })
    assert.deepEqual(open(136, { board: invalid }), {
      ok: false,
      error: { code: 'invalid-config', field: 'board' },
    })
  }
  for (const changes of [
    { saleRefundPercent: undefined },
    { saleRefundPercent: 101 },
    {
      board: board.with(3, { ...board[3], price: Number.MAX_SAFE_INTEGER }),
      mortgage: { ...mortgage, redemptionPercent: 101 },
    },
    { mortgage: { ...mortgage, redemptionPercent: -1 } },
    { mortgage: { ...mortgage, durationRounds: 0 } },
    { mortgage: { ...mortgage, advancePercent: 50.5 } },
  ]) {
    assert.equal(open(136, changes).error?.code, 'invalid-config', JSON.stringify(changes))
  }
})

test('rent uses the owned count, development level or actual dice, isolated from input and view edits', () => {
  for (const [seed, propertyId, amount] of [
    [18, 'park', 5],
    [24, 'east', 30],
    [307, 'east', 90],
    [181, 'mill', 42], // 4 + 2
  ]) {
    const bill = play(open(seed).state, 'roll').bill
    assert.equal(bill.propertyId, propertyId)
    assert.equal(bill.assessedAmount, amount)
  }
  const inputs = globalThis.structuredClone({ board, mortgage })
  const { state } = open(289, inputs)
  const view = getPlayerView(mode, state, null)
  inputs.board[2].rent.amounts[1] = 99
  inputs.mortgage.advancePercent = 1
  view.board[2].rent.amounts[1] = 1
  assert.equal(state.config.mortgage.advancePercent, 50)
  for (const [start, amount] of [
    [state, 10],
    [play(state, 'build', 'park'), 35],
  ]) {
    const visit = play(play(start, 'roll'), 'roll')
    assert.equal(visit.bill.assessedAmount, amount)
  }
})

test('the view and commands enforce permitted actions, ownership, cash and exact payloads', () => {
  const build = { type: 'build', propertyId: 'park' }
  const blocked = { ...mode, canManageProperty: () => false }
  reject(open(136, {}, blocked).state, build, 'illegal-action', blocked)
  reject(open(18).state, { ...build, propertyId: 'grove' }, 'invalid-target')
  const { state } = open(136, { startingCash: 0 })
  reject(state, build, 'insufficient-funds')
  for (const propertyId of ['east', 'home', 'missing', '__proto__']) {
    reject(state, { type: 'mortgage', propertyId }, 'invalid-target')
  }
  const forged = { type: 'mortgage', propertyId: 'park', amount: 999 }
  assert.deepEqual(execute(mode, state, command(state, forged), 1000), {
    ok: false,
    error: { code: 'illegal-action' },
  })
  const pledged = play(state, 'mortgage', 'park')
  reject(pledged, { type: 'redeem', propertyId: 'park' }, 'insufficient-funds')
})

test('build limits reset on a bonus roll and both building and selling keep levels even', () => {
  // Two consecutive doubles reset the allowance without changing the owner or round.
  const built = play(open().state, 'build', 'grove')
  const restored = JSON.parse(JSON.stringify(built))
  reject(restored, { type: 'build', propertyId: 'park' }, 'invalid-target')
  reject(restored, { type: 'mortgage', propertyId: 'park' }, 'invalid-target')
  const bonus = play(play(restored, 'build', 'pier'), 'roll')
  reject(bonus, { type: 'build', propertyId: 'grove' }, 'invalid-target')
  const capped = play(play(bonus, 'build', 'pier'), 'roll')
  reject(capped, { type: 'build', propertyId: 'pier' }, 'invalid-target')
  const even = play(bonus, 'build', 'park')
  const next = play(even, 'roll')
  const taller = play(next, 'build', 'grove')
  assert.equal(taller.properties.grove.level, 2)
  reject(taller, { type: 'sell-level', propertyId: 'park' }, 'invalid-target')
  const sold = play(next, 'sell-level', 'grove')
  assert.equal(sold.players[0].cash, next.players[0].cash + 10)
  assert.equal(play(sold, 'build', 'grove').properties.grove.level, 1)
})

test('mortgage and redemption round in opposite directions and apply only once', () => {
  const priced = board.with(3, { ...board[3], price: Number.MAX_SAFE_INTEGER })
  const { state } = open(136, { board: priced, startingCash: 450_359_962_737_051 })
  const pledged = play(state, 'mortgage', 'pier')
  assert.equal(pledged.players[0].cash, 4_953_959_590_107_546)
  assert.equal(pledged.properties.pier.mortgageExpiryRound, 4)
  reject(pledged, { type: 'mortgage', propertyId: 'pier' }, 'invalid-target')
  const redeemed = play(pledged, 'redeem', 'pier')
  assert.equal(redeemed.players[0].cash, 0)
  assert.equal(redeemed.properties.pier.mortgageExpiryRound, undefined)
  reject(redeemed, { type: 'redeem', propertyId: 'pier' }, 'invalid-target')
})

test('exit liquidates improvements and unpledged titles once, caps payment and cancels doubles', () => {
  for (const [startingCash, paid, remaining] of [
    [21, 40, 0],
    [100, 90, 29],
  ]) {
    const built = play(open(307, { startingCash }).state, 'build', 'grove')
    const pending = play(play(built, 'mortgage', 'pier'), 'roll')
    assert.equal(pending.move.bonusRoll, true)
    const input = command(pending, { type: 'surrender' })
    const result = execute(mode, pending, input, 1000)
    assert.equal(result.ok, true)
    assert.deepEqual(result.events[0], { type: 'assets-liquidated', playerId: 'A', amount: 30 })
    const payment = result.events[1]
    assert.equal(payment.type, 'bill-paid')
    assert.equal(payment.assessedAmount, 90)
    assert.equal(payment.paidAmount, paid)
    assert.equal(payment.creditedAmount, paid)
    assert.deepEqual(
      result.state.players.map((p) => p.cash),
      [remaining, startingCash + paid]
    )
    for (const id of ['grove', 'park', 'pier']) {
      assert.deepEqual(result.state.properties[id], { ownerId: null })
    }
    assert.equal(result.state.result.winnerId, 'B')
    assert.equal(result.state.move, null)
    assert.deepEqual(execute(mode, result.state, input, 1001), {
      ok: false,
      error: { code: 'finished' },
    })
  }
})

test('a roll cannot open a bill that would overflow the creditor after a sale or liquidation', () => {
  const max = Number.MAX_SAFE_INTEGER
  const { state } = open(307, {
    startingCash: max - 60,
    board: board.with(1, { ...board[1], rent: { ...level, buildCost: max - 100 } }),
  })
  // A has 40 cash against 90 rent. The creditor can only receive another 60.
  const built = play(state, 'build', 'grove')
  assert.equal(built.players[0].cash, 40)
  const before = globalThis.structuredClone(built)
  assert.deepEqual(execute(mode, built, command(built, { type: 'roll' }), 1000), {
    ok: false,
    error: { code: 'invalid-state' },
  })
  assert.deepEqual(built, before)
})

test('inconsistent saved improvements, mortgages and build limits disable actions', () => {
  const { state } = open()
  for (const change of [
    (s) => {
      delete s.properties.park
    },
    (s) => {
      s.properties.park.level = 2
    },
    (s) => {
      s.properties.park.level = -1
    },
    (s) => {
      s.properties.park.mortgageExpiryRound = s.round
    },
    (s) => {
      s.config.mortgage.advancePercent = 0.25
    },
    (s) => {
      s.turn.builtGroupIds = {}
    },
    (s) => {
      s.turn.builtGroupIds = ['green', 'green']
    },
    (s) => {
      s.turn.builtGroupIds = ['missing']
    },
  ]) {
    const saved = JSON.parse(JSON.stringify(state))
    change(saved)
    reject(saved, { type: 'roll' }, 'invalid-state')
  }
})
