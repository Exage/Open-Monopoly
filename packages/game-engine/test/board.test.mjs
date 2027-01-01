import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { mode, rollInput, setup } from './first-turn.ts'

const start = { id: 'home', type: 'start' }
const property = { id: 'port', type: 'property', groupId: 'blue', price: 40, rent: 8 }
const transfer = { id: 'ferry', type: 'transfer', targetId: 'port', resolveLanding: true }
const rewards = { lapIncome: 7 }

function openBoard(board, settings = {}, rules = mode) {
  const config = { ...setup.preset.config, board, ...settings }
  return createGame(rules, { ...setup, seed: 3, preset: { config, editable: [] } }, 1000)
}

test('a roll wraps at the end of each configured ring', () => {
  for (const length of [7, 24, 40]) {
    const board = Array.from({ length }, (_, i) => ({ id: `cell-${i}`, type: 'empty' }))
    board[length - 2] = start
    const opened = openBoard(board, rewards)
    assert.equal(opened.ok, true)
    const { state } = opened
    assert.deepEqual(state.config.board, board)
    const rolled = execute(mode, state, rollInput(state), 2000)
    assert.equal(rolled.ok, true)
    assert.deepEqual(rolled.events[0].dice, [2, 3])
    assert.deepEqual(rolled.events[1].passed, [`cell-${length - 1}`, 'cell-0', 'cell-1', 'cell-2'])
    assert.equal(rolled.state.players[0].position, 'cell-3')
    assert.equal(rolled.state.players[0].cash, 100)
  }
})

test('a backward roll from index 2 wraps to index 37 on a 40-cell board', () => {
  const rules = { id: 'reverse', version: 1, rollDirection: 'backward' }
  const board = Array.from({ length: 40 }, (_, i) => ({ id: `cell-${i}`, type: 'empty' }))
  board[2] = start
  const { state } = openBoard(board, rewards, rules)
  const rolled = execute(rules, state, rollInput(state, rules), 2000)
  assert.equal(rolled.ok, true)
  assert.deepEqual(rolled.events[1], {
    type: 'moved',
    playerId: 'A',
    direction: 'backward',
    from: 'home',
    passed: ['cell-1', 'cell-0', 'cell-39', 'cell-38'],
    to: 'cell-37',
  })
  assert.equal(rolled.state.players[0].position, 'cell-37')
})

test('a mode without a start rule earns only the income for each lap', () => {
  const { state } = openBoard([start], rewards)
  const rolled = execute(mode, state, rollInput(state), 2000)
  assert.equal(rolled.ok, true)
  assert.deepEqual(rolled.events[1].passed, ['home', 'home', 'home', 'home'])
  assert.equal(rolled.events[1].to, 'home')
  assert.equal(rolled.state.players[0].cash, 135)
  assert.equal(rolled.state.players[1].cash, 100)
})

test('a backward roll earns no lap income for passing or landing on start', () => {
  const rules = { id: 'reverse', version: 1, rollDirection: 'backward' }
  const { state } = openBoard([start], rewards, rules)
  const rolled = execute(rules, state, rollInput(state, rules), 2000)
  assert.equal(rolled.ok, true)
  assert.equal(rolled.state.players[0].cash, 100)
  assert.equal(
    rolled.events.some((event) => event.type === 'cash-credited'),
    false
  )
})

test('a mode receives only the final landing, after all five forward laps', () => {
  const calls = []
  const rule = {
    validate: (config) => config.rate === 3,
    onLand(ctx) {
      calls.push(ctx)
      return { effect: { kind: 'credit', amount: ctx.config.rate * 2 } }
    },
  }
  const rules = { ...mode, cells: { start: rule } }
  const board = [{ ...start, config: { rate: 3 } }]
  const { state } = openBoard(board, rewards, rules)
  const input = rollInput(state, rules)
  assert.deepEqual(calls, [])
  const rolled = execute(rules, state, input, 2000)
  assert.equal(rolled.ok, true)
  assert.deepEqual(calls, [
    { actorId: 'A', cellId: 'home', round: 1, config: { rate: 3 }, data: null },
  ])
  assert.notEqual(calls[0].config, state.config.board[0].config)
  assert.equal(rolled.state.players[0].cash, 141)
  assert.deepEqual(
    rolled.events.slice(2, -1).map((event) => event.amount),
    [7, 7, 7, 7, 7, 6]
  )
})

test('cell config requires a matching rule and must pass its validator', () => {
  const rules = { ...mode, cells: { start: { validate: () => false, onLand: assert.fail } } }
  for (const supplied of [mode, rules]) {
    assert.deepEqual(openBoard([{ ...start, config: { rate: 1 } }], {}, supplied), {
      ok: false,
      error: { code: 'invalid-config', field: 'board' },
    })
  }
})

test('a custom type uses its own rule and copies nested JSON into the board and view', () => {
  const rule = {
    validate: (config) => config === null || config.rates?.[0] === 3,
    onLand: assert.fail,
  }
  const rules = { ...mode, cells: { savings: rule } }
  const cell = { id: 'one', type: 'savings', config: { rates: [3] } }
  const board = [start, cell, { ...cell, id: 'two', config: null }]
  const opened = openBoard(board, {}, rules)
  assert.equal(opened.ok, true)
  cell.config.rates[0] = 9
  const { state } = opened
  const view = getPlayerView(rules, state, null)
  assert.deepEqual(view.board[1].config, { rates: [3] })
  assert.equal(view.board[2].config, null)
  view.board[1].config.rates[0] = 0
  assert.deepEqual(state.config.board[1].config, { rates: [3] })
})

test('custom rules cannot be inherited or mix in built-in fields', () => {
  const rules = { ...mode, cells: { savings: { validate: () => true, onLand: assert.fail } } }
  const cell = { id: 'bank', type: 'savings' }
  for (const invalid of [
    { ...cell, type: 'constructor' },
    { ...cell, type: 'toString' },
    { ...cell, type: 'missing' },
    { ...cell, price: 20 },
    { ...cell, targetId: 'home' },
    { ...cell, type: 'empty', config: null },
    { ...property, config: {} },
    { ...transfer, targetId: 'home', config: {} },
  ]) {
    assert.deepEqual(
      openBoard([start, invalid], invalid.type === 'property' ? { groups: ['blue'] } : {}, rules),
      {
        ok: false,
        error: { code: 'invalid-config', field: 'board' },
      }
    )
  }
})

test('invalid outcomes and balance overflow roll back earlier lap credits', () => {
  for (const effect of [
    null,
    { kind: 'unknown' },
    { kind: 'credit', amount: -1 },
    { kind: 'credit', amount: 0.5 },
    { kind: 'credit', amount: 3n },
    { kind: 'credit', amount: Number.MAX_SAFE_INTEGER },
  ]) {
    const rule = { validate: () => true, onLand: () => ({ effect }) }
    const rules = { ...mode, cells: { start: rule } }
    const { state } = openBoard([start], rewards, rules)
    const before = JSON.parse(JSON.stringify(state))
    assert.deepEqual(execute(rules, state, rollInput(state, rules), 2000), {
      ok: false,
      error: { code: 'invalid-state' },
    })
    assert.deepEqual(state, before)
  }
})

test('a saved board exposes group membership and targets in either direction by ID', () => {
  const board = [
    start,
    transfer,
    property,
    { ...property, id: 'pier' },
    { id: 'return', type: 'transfer', targetId: 'home', resolveLanding: false },
  ]
  const input = board.map((cell) => ({ ...cell }))
  const groups = ['blue']
  const opened = openBoard(input, { groups })
  assert.equal(opened.ok, true)
  input[1].targetId = 'changed'
  input[2].groupId = 'changed'
  groups[0] = 'changed'

  const state = JSON.parse(JSON.stringify(opened.state))
  assert.deepEqual(state.config.board, board)
  assert.deepEqual(state.config.groups, ['blue'])
  state.config.board[1].privateData = 'hidden'
  const view = getPlayerView(mode, state, null)
  assert.deepEqual(view.board, board)
  view.board[1].targetId = 'changed'
  assert.equal(state.config.board[1].targetId, 'port')
})

test('group declarations must be valid, unique and in use', () => {
  for (const groups of [null, 'blue', ['blue', ' '], ['blue', 'blue'], ['blue', 'red']]) {
    assert.deepEqual(openBoard([start, property], { groups }), {
      ok: false,
      error: { code: 'invalid-config', field: 'groups' },
    })
  }
})

test('invalid cells and broken references prevent the match from opening', () => {
  assert.deepEqual(openBoard([start, property]), {
    ok: false,
    error: { code: 'invalid-config', field: 'board' },
  })
  for (const cell of [
    null,
    { id: ' ', type: 'empty' },
    { id: 'park', type: 'empty', groupId: 'blue' },
    { id: 'park', type: 'property', price: 10, rent: 2 },
    { ...property, id: 'park', groupId: 'red' },
    { ...property, id: 'park', targetId: 'home' },
    { id: 'ferry', type: 'transfer', resolveLanding: true },
    { ...transfer, targetId: 0 },
    { ...transfer, targetId: 'missing' },
    { ...transfer, targetId: transfer.id },
    { id: 'ferry', type: 'transfer', targetId: 'port' },
    { ...transfer, resolveLanding: 'yes' },
  ]) {
    assert.deepEqual(openBoard([start, property, cell], { groups: ['blue'] }), {
      ok: false,
      error: { code: 'invalid-config', field: 'board' },
    })
  }
})

const transferBoard = [
  start,
  { id: 'tram', type: 'transfer', targetId: 'ferry', resolveLanding: true },
  { id: 'port', type: 'transfer', targetId: 'home', resolveLanding: true },
  { ...transfer, resolveLanding: false },
]

test('a transfer to start preserves lap income and only resolves an enabled landing', () => {
  for (const resolveLanding of [true, false]) {
    const rule = { validate: () => true, onLand: () => ({ effect: { kind: 'credit', amount: 3 } }) }
    const rules = { ...mode, cells: { start: rule } }
    const board = transferBoard.with(3, { ...transfer, targetId: 'home', resolveLanding })
    const { state } = openBoard(board, rewards, rules)
    const rolled = execute(rules, state, rollInput(state, rules), 2000)
    assert.equal(rolled.ok, true)
    assert.deepEqual(rolled.events.slice(2), [
      { type: 'cash-credited', playerId: 'A', reason: 'lap-income', amount: 7 },
      { type: 'moved', playerId: 'A', from: 'tram', to: 'ferry', direction: 'direct', passed: [] },
      { type: 'moved', playerId: 'A', from: 'ferry', to: 'home', direction: 'direct', passed: [] },
      ...(resolveLanding
        ? [{ type: 'cash-credited', playerId: 'A', reason: 'start-landing-bonus', amount: 3 }]
        : []),
      { type: 'turn-started', playerId: 'B', round: 1 },
    ])
    assert.equal(rolled.state.players[0].cash, resolveLanding ? 110 : 107)
    assert.equal(rolled.state.players[0].position, 'home')
  }
})

test('only a chain that keeps resolving landings can form an automatic cycle', () => {
  const loop = { ...transfer, targetId: 'tram' }
  assert.deepEqual(openBoard(transferBoard.with(3, loop)), {
    ok: false,
    error: { code: 'invalid-config', field: 'board' },
  })

  const { state } = openBoard(transferBoard.with(3, { ...loop, resolveLanding: false }))
  const rolled = execute(mode, state, rollInput(state), 2000)
  assert.equal(rolled.ok, true)
  assert.equal(rolled.state.players[0].position, 'tram')
  assert.deepEqual(
    rolled.events.filter((event) => event.type === 'moved').map((event) => event.to),
    ['tram', 'ferry', 'tram']
  )
})

test('only landing triggers transfers and resolveLanding can stop the chain on a transfer', () => {
  const { state } = openBoard(transferBoard)
  const rolled = execute(mode, state, rollInput(state), 2000)
  assert.equal(rolled.ok, true)
  assert.deepEqual(rolled.events, [
    { type: 'dice-rolled', playerId: 'A', dice: [2, 3] },
    {
      type: 'moved',
      playerId: 'A',
      from: 'home',
      to: 'tram',
      direction: 'forward',
      passed: ['tram', 'port', 'ferry', 'home'],
    },
    { type: 'moved', playerId: 'A', from: 'tram', to: 'ferry', direction: 'direct', passed: [] },
    { type: 'moved', playerId: 'A', from: 'ferry', to: 'port', direction: 'direct', passed: [] },
    { type: 'turn-started', playerId: 'B', round: 1 },
  ])
  assert.equal(rolled.state.players[0].position, 'port')
  assert.equal(rolled.state.revision, state.revision + 1)
})

test('a cycle or missing transfer target rejects the entire roll after restoring a match', () => {
  const { state } = openBoard(transferBoard)
  const input = rollInput(state)
  for (const targetId of ['tram', 'missing']) {
    const restored = JSON.parse(JSON.stringify(state))
    restored.config.board[3] = { ...transfer, targetId }
    const before = JSON.parse(JSON.stringify(restored))
    assert.deepEqual(execute(mode, restored, input, 2000), {
      ok: false,
      error: { code: 'invalid-state' },
    })
    assert.deepEqual(restored, before)
  }
})
