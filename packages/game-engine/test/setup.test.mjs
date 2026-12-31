import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute } from '@open-monopoly/game-engine'
import { mode, rollInput, setup } from './first-turn.ts'

const board = [
  { id: 'start', type: 'start' },
  ...Array.from({ length: 7 }, (_, index) => ({
    id: 'p' + index,
    type: 'property',
    groupId: 'blue',
    price: 20,
    rent: 10,
  })),
]
const config = { board, groups: ['blue'], startingCash: 100, minPlayers: 2, maxPlayers: 4 }
const preset = {
  config,
  editable: [
    { key: 'minPlayers', min: 2, max: 4 },
    { key: 'maxPlayers', min: 2, max: 4 },
    { key: 'startingCash', min: 10, max: 200 },
    { key: 'propertyPrices', min: 0, max: 50 },
    { key: 'propertyRents', min: 0, max: 20 },
    { key: 'startingOwnership', maxPerPlayer: 2 },
    { key: 'boardId', options: { small: { board: setup.preset.config.board } } },
  ],
}
const startingOwnership = { kind: 'random-per-player', count: 2 }
const match = { ...setup, preset, playerIds: ['A', 'B', 'C'] }

function reject(field, changes) {
  const input = { ...match, ...changes }
  const before = globalThis.structuredClone(input)
  assert.deepEqual(createGame(mode, input, 1000), {
    ok: false,
    error: { code: 'invalid-config', field },
  })
  assert.deepEqual(input, before)
}

test('only explicitly editable settings with valid bounds can be used', () => {
  const cash = { key: 'startingCash', min: 0, max: 200 }
  for (const editable of [
    [cash, cash],
    [null],
    [{ ...cash, key: 'unknown' }],
    [{ ...cash, min: 201 }],
    [{ ...cash, max: 0.5 }],
    [{ key: 'boardId', options: {} }],
    [{ key: 'startingOwnership', maxPerPlayer: 0 }],
  ]) {
    reject('preset', { preset: { config, editable } })
  }
  for (const overrides of [
    null,
    [],
    'invalid',
    { board },
    { groups: [] },
    { lapIncome: 5 },
    { startingOwnership, seed: 1 },
    JSON.parse('{"__proto__":{}}'),
  ]) {
    reject('overrides', { overrides })
  }
  for (const startingCash of [9, 201, 10.1, null, '10', NaN]) {
    reject('startingCash', { overrides: { startingCash } })
  }
  for (const boardId of ['unknown', 'constructor', '__proto__', 1, board]) {
    reject('boardId', { overrides: { boardId } })
  }
})

test('the resolved player limits must agree with each other and the seated players', () => {
  reject('minPlayers', { overrides: { minPlayers: 1 } })
  reject('maxPlayers', { overrides: { minPlayers: 4, maxPlayers: 3 } })
  reject('playerIds', { overrides: { minPlayers: 4 } })
  reject('playerIds', { overrides: { maxPlayers: 2 } })
  reject('playerIds', { playerIds: ['A', 'B', 'C', 'D', 'E'] })
  const overrides = { minPlayers: 3, maxPlayers: 3 }
  assert.equal(createGame(mode, { ...match, overrides }, 0).ok, true)
})

test('prices and rents can only target properties on the selected board', () => {
  for (const key of ['propertyPrices', 'propertyRents']) {
    for (const values of [
      [],
      null,
      { start: 5 },
      { unknown: 5 },
      { p0: 51 },
      { p0: -1 },
      { p0: 0.2 },
    ]) {
      reject(key, { overrides: { [key]: values } })
    }
    reject(key, { overrides: { [key]: { p0: 5 }, boardId: 'small' } })
  }
  const overrides = { boardId: 'small' }
  const { state } = createGame(mode, { ...match, overrides }, 0)
  assert.deepEqual(state.config.board, setup.preset.config.board)
  assert.equal('groups' in state.config, false)
  assert.deepEqual(state.properties, {})
})

test('an invalid or impossible grant fails before opening a match', () => {
  for (const value of [
    null,
    { kind: 'unknown' },
    { kind: 'none', count: 1 },
    { ...startingOwnership, count: 0 },
    { ...startingOwnership, count: 1.5 },
    { ...startingOwnership, count: 3 },
    { ...startingOwnership, playerId: 'A' },
  ]) {
    reject('startingOwnership', { overrides: { startingOwnership: value } })
  }
  reject('startingOwnership', { overrides: { startingOwnership, boardId: 'small' } })
  reject('startingOwnership', {
    playerIds: ['A', 'B', 'C', 'D'],
    preset: { config: { ...config, startingOwnership }, editable: [] },
  })
})

test('a single shuffle deals in seating order and the saved counter determines the next roll', () => {
  const input = { ...match, overrides: { startingOwnership } }
  const opened = createGame(mode, input, 1000)
  assert.equal(opened.ok, true)
  const { state, events } = opened
  assert.equal(state.revision, 0)
  assert.equal(state.decision.type, 'roll')
  assert.equal(state.bill, null)
  assert.deepEqual(events, [{ type: 'turn-started', playerId: 'A', round: 1 }])
  assert.deepEqual(
    state.players.map((player) => player.cash),
    [100, 100, 100]
  )
  assert.deepEqual(state.properties, {
    p0: { ownerId: 'C' },
    p1: { ownerId: 'B' },
    p2: { ownerId: 'A' },
    p3: { ownerId: null },
    p4: { ownerId: 'C' },
    p5: { ownerId: 'A' },
    p6: { ownerId: 'B' },
  })
  assert.equal(state.randomState, 3041712768)
  assert.deepEqual(createGame(mode, input, 1000), opened)
  const restored = JSON.parse(JSON.stringify(state))
  const rolled = execute(mode, state, rollInput(state), 2000)
  assert.deepEqual(rolled.events[0].dice, [4, 3])
  assert.deepEqual(execute(mode, restored, rollInput(restored), 2000), rolled)
})

test('disabling a preset deal leaves every property free and consumes no random draws', () => {
  const withDeal = { ...preset, config: { ...config, startingOwnership } }
  const overrides = { startingOwnership: { kind: 'none' } }
  const { state } = createGame(mode, { ...match, preset: withDeal, overrides }, 0)
  assert.equal(state.randomState, match.seed)
  assert.ok(Object.values(state.properties).every(({ ownerId }) => ownerId === null))
  assert.deepEqual(execute(mode, state, rollInput(state), 1).events[0].dice, [1, 5])
})

test('only the resolved settings survive setup and later input edits', () => {
  const overrides = {
    startingOwnership,
    startingCash: 10,
    propertyPrices: { p0: 0 },
    propertyRents: { p1: 0 },
  }
  const input = globalThis.structuredClone({ ...match, overrides })
  const { state } = createGame(mode, input, 0)
  assert.deepEqual(input, { ...match, overrides })
  input.preset.config.board[2].price = 500
  input.preset.config.groups[0] = 'red'
  input.overrides.startingOwnership.count = 1
  input.overrides.propertyPrices.p0 = 5
  input.overrides.propertyRents.p1 = 2
  assert.deepEqual(state.config, {
    ...config,
    startingCash: 10,
    startingOwnership,
    board: board.with(1, { ...board[1], price: 0 }).with(2, { ...board[2], rent: 0 }),
  })
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state)
})

test('omitted and explicitly undefined preset options produce the same JSON snapshot', () => {
  const config = {
    ...setup.preset.config,
    minPlayers: undefined,
    maxPlayers: undefined,
    groups: undefined,
    lapIncome: undefined,
    startingOwnership: undefined,
  }
  const input = { ...setup, preset: { config, editable: [] } }
  const opened = createGame(mode, input, 0)
  assert.deepEqual(opened, createGame(mode, setup, 0))
  assert.deepEqual(opened, JSON.parse(JSON.stringify(opened)))
})
