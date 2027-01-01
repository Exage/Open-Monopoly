import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { classicMode, classicPreset, configurableClassicPreset } from '@open-monopoly/game-modes'

const setup = {
  matchId: 'classic-presets',
  playerIds: ['A', 'B'],
  seed: 204,
  preset: configurableClassicPreset,
}

function act(state, type) {
  const { actorId, id } = state.decision
  const view = getPlayerView(classicMode, state, actorId)
  const action = view.legalActions.find((action) => action.type === type)
  assert.ok(action, `Expected a legal ${type} action`)
  const result = execute(
    classicMode,
    state,
    { kind: 'player', actorId, expectedRevision: view.revision, decisionId: id, action },
    1000 + view.revision
  )
  assert.equal(result.ok, true)
  return result.state
}

test('the same classic rules start a fixed match or a configurable harbor match', () => {
  const fixed = createGame(classicMode, { ...setup, preset: classicPreset }, 0)
  const harbor = createGame(classicMode, setup, 0)
  assert.equal(fixed.ok, true)
  assert.equal(harbor.ok, true)
  assert.deepEqual(
    fixed.state.players.map((player) => player.cash),
    [100, 100]
  )
  assert.deepEqual(
    harbor.state.players.map((player) => player.cash),
    [200, 200]
  )
  assert.deepEqual(Object.keys(fixed.state.properties), ['park'])
  assert.equal(Object.keys(harbor.state.properties).length, 7)
  assert.ok(Object.values(harbor.state.properties).every((title) => title.ownerId === null))
  assert.deepEqual(
    createGame(
      classicMode,
      { ...setup, preset: classicPreset, overrides: { startingCash: 200 } },
      0
    ),
    { ok: false, error: { code: 'invalid-config', field: 'overrides' } }
  )
})

test('the selected board uses the room values for lap income, purchase and rent', () => {
  const overrides = {
    startingCash: 120,
    lapIncome: 20,
    propertyPrices: { park: 70 },
    propertyRents: { park: 25 },
    boardId: 'classic',
  }
  const opened = createGame(classicMode, { ...setup, overrides }, 0)
  assert.equal(opened.ok, true)
  assert.deepEqual(opened.state.config.groups, ['green'])
  assert.deepEqual(Object.keys(opened.state.properties), ['park'])

  // Both players roll six, passing start and landing on the park.
  const purchase = act(opened.state, 'roll')
  assert.equal(purchase.decision.price, 70)
  assert.equal(purchase.players[0].cash, 140)
  const bought = act(purchase, 'buy')
  assert.equal(bought.players[0].cash, 70)
  const visit = act(bought, 'roll')
  assert.equal(visit.bill.assessedAmount, 25)
  const paid = act(visit, 'pay')
  assert.deepEqual(
    paid.players.map((player) => player.cash),
    [95, 115]
  )
  assert.equal(classicPreset.config.board[2].price, 60)
  assert.equal(classicPreset.config.board[2].rent.fullSetRent, 15)
})

test('a free starting title earns its printed rent on the first visit', () => {
  const overrides = {
    boardId: 'harbor',
    startingOwnership: { kind: 'random-per-player', count: 2 },
  }
  const opened = createGame(classicMode, { ...setup, playerIds: ['A', 'B', 'C'], overrides }, 0)
  assert.equal(opened.ok, true)
  const view = getPlayerView(classicMode, opened.state, null)
  assert.deepEqual(
    view.players.map((player) => player.cash),
    [200, 200, 200]
  )
  assert.equal(view.properties.marina.ownerId, 'B')
  assert.equal(view.properties.lighthouse.ownerId, null)
  assert.equal(view.decision.type, 'roll')
  assert.equal(view.bill, null)

  const visit = act(opened.state, 'roll')
  assert.equal(visit.bill.propertyId, 'marina')
  assert.equal(visit.bill.creditorId, 'B')
  assert.equal(visit.bill.assessedAmount, 35)
  const paid = act(visit, 'pay')
  assert.deepEqual(
    paid.players.map((player) => player.cash),
    [165, 235, 200]
  )
})

test('the configurable preset enforces room limits and the selected board inventory', () => {
  for (const overrides of [
    { minPlayers: 3 },
    { maxPlayers: 7 },
    { startingCash: 1001 },
    { lapIncome: 101 },
    { propertyPrices: { park: 501 } },
    { propertyRents: { park: 501 } },
    { auctionStep: 0 },
    { auctionStep: 101 },
    { tradeLimit: -1 },
    { tradeLimit: 6 },
    { boardId: 'classic', propertyPrices: { marina: 20 } },
    { boardId: 'classic', startingOwnership: { kind: 'random-per-player', count: 1 } },
    { startingOwnership: { kind: 'random-per-player', count: 4 } },
  ]) {
    const result = createGame(classicMode, { ...setup, overrides }, 0)
    assert.equal(result.ok, false, JSON.stringify(overrides))
    assert.equal(result.error.code, 'invalid-config')
  }
})
