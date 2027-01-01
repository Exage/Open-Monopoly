import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { setup } from './first-turn.ts'

const start = { type: 'start', id: 'home' }
const empty = { type: 'empty', id: 'square' }
const gate = { type: 'gate', id: 'gate', config: { amount: 70 } }
const timers = { roll: null, purchase: null, payment: 100, 'cell-choice': 50 }
const rules = {
  id: 'cells',
  version: 1,
  canSurrender: (type) => type === 'payment',
  onTimeout: (type) => (type === 'cell-choice' ? 'choose-default' : 'eliminate'),
}
const fee = {
  validate: (config) => config.amount > 0,
  onLand: ({ config }) => ({ effect: { kind: 'bill', amount: config.amount } }),
}

function open(cells, settings = {}, seed = 4) {
  const config = { board: [start, empty, gate], startingCash: 100, timers, ...settings }
  const mode = { ...rules, cells }
  const result = createGame(mode, { ...setup, seed, preset: { config, editable: [] } }, 0)
  return { mode, ...result }
}

function play({ mode, state }, action = { type: 'roll' }, nowMs = 10) {
  const { actorId, id, deadlineMs } = state.decision
  const input =
    action.type === 'expire'
      ? { kind: 'expire', decisionId: id, deadlineMs }
      : { kind: 'player', actorId, expectedRevision: state.revision, decisionId: id, action }
  const before = globalThis.structuredClone(state)
  const result = execute(mode, state, input, nowMs)
  assert.deepEqual(state, before)
  return result
}

test('a saved cell bill debits only the visitor and then grants the pending bonus roll', () => {
  const game = open({ gate: fee })
  const { state, events } = play(game)
  const bill = {
    id: state.decision.billId,
    reason: 'cell',
    cellId: 'gate',
    debtorId: 'A',
    creditorId: null,
    assessedAmount: 70,
  }
  assert.deepEqual(events.at(-1), { type: 'bill-opened', bill })
  assert.deepEqual(getPlayerView(game.mode, state, null).bill, bill)
  assert.equal(state.players[0].cash, 100)
  const restored = JSON.parse(JSON.stringify(state))
  const paid = play({ ...game, state: restored }, { type: 'pay' })
  assert.deepEqual(paid.events, [
    {
      type: 'bill-paid',
      billId: bill.id,
      debtorId: 'A',
      creditorId: null,
      cellId: 'gate',
      assessedAmount: 70,
      paidAmount: 70,
      creditedAmount: 0,
    },
    { type: 'bonus-roll-granted', playerId: 'A', consecutiveDoubles: 1 },
  ])
  assert.deepEqual(
    paid.state.players.map((p) => p.cash),
    [30, 100]
  )
  assert.equal(paid.state.bill, null)
  for (const changes of [{ creditorId: 'B' }, { cellId: 'home' }, { assessedAmount: 0 }]) {
    const invalid = { ...state, bill: { ...bill, ...changes } }
    assert.deepEqual(play({ ...game, state: invalid }, { type: 'pay' }), {
      ok: false,
      error: { code: 'invalid-state' },
    })
  }
})

test('a payment timeout and surrender liquidate the same assets toward a bank shortfall', () => {
  const title = { id: 'port', type: 'property', groupId: 'blue', price: 40, rent: 10 }
  const game = open(
    { gate: fee },
    {
      board: [start, title, gate, { ...title, id: 'pier' }],
      startingCash: 10,
      groups: ['blue'],
      startingOwnership: { kind: 'random-per-player', count: 1 },
      mortgage: { advancePercent: 50, redemptionPercent: 55, durationRounds: 3 },
    },
    17
  )
  const pending = { mode: game.mode, state: play(game).state }
  assert.equal(play(pending, { type: 'pay' }).error.code, 'insufficient-funds')
  const exit = play(pending, { type: 'surrender' })
  assert.deepEqual(play(pending, { type: 'expire' }, 110), exit)
  assert.deepEqual(exit.events[0], { type: 'assets-liquidated', playerId: 'A', amount: 20 })
  assert.equal(exit.events[1].paidAmount, 30)
  assert.equal(exit.events[1].creditedAmount, 0)
  assert.deepEqual(
    exit.state.players.map((p) => p.cash),
    [0, 10]
  )
  assert.equal(exit.state.properties.port.ownerId, null)
  assert.equal(exit.state.result.winnerId, 'B')
})

test('crossings precede the final landing, including an exact stop on start', () => {
  const calls = []
  const rule = {
    validate: () => true,
    onPass({ cellId }) {
      calls.push(['pass', cellId])
      return { kind: 'credit', amount: 1 }
    },
    onLand({ cellId, data }) {
      calls.push(['land', cellId])
      assert.equal(data, null)
      return { effect: { kind: 'credit', amount: 4 } }
    },
  }
  const first = { ...gate, id: 'first' }
  const landed = play(open({ gate: rule }, { board: [start, first, gate] }))
  assert.deepEqual(calls, [
    ['pass', 'first'],
    ['land', 'gate'],
  ])
  assert.deepEqual(
    landed.events.slice(2, 5).map((e) => e.reason ?? e.type),
    ['cell-passed', 'cell-pass', 'cell-landing']
  )
  assert.equal(landed.state.players[0].cash, 105)
  calls.length = 0
  const exact = play(open({ gate: rule, start: rule }, { board: [start, first] }))
  assert.equal(exact.ok, true)
  assert.deepEqual(exact.events.slice(-4, -1), [
    { type: 'cell-passed', playerId: 'A', cellId: 'home' },
    { type: 'cash-credited', playerId: 'A', reason: 'cell-pass', amount: 1 },
    { type: 'cash-credited', playerId: 'A', reason: 'start-landing-bonus', amount: 4 },
  ])
  assert.deepEqual(calls, [
    ['pass', 'first'],
    ['pass', 'home'],
    ['land', 'home'],
  ])
})

const choice = { kind: 'choice', options: ['take', 'wait'], defaultId: 'wait' }

test('replies are bound to the saved cell and only a valid choice or timeout runs its handler', () => {
  const calls = []
  const rule = {
    validate: () => true,
    onLand: () => ({ nextData: { total: 7 }, effect: choice }),
    onChoice({ cellId, data }, optionId) {
      calls.push([cellId, optionId])
      return { effect: { kind: 'credit', amount: data.total } }
    },
  }
  const game = open({ gate: rule })
  const { state } = play(game)
  const pending = { mode: game.mode, state: JSON.parse(JSON.stringify(state)) }
  const view = getPlayerView(game.mode, state, 'A')
  assert.equal('cellStates' in view, false)
  assert.equal(view.decision.type, 'cell-choice')
  assert.equal(view.decision.cellId, 'gate')
  for (const viewer of [null, 'B', 'unknown']) {
    const other = getPlayerView(game.mode, state, viewer)
    assert.deepEqual(other.legalActions, [])
    assert.equal('options' in other.decision, false)
    assert.equal('defaultId' in other.decision, false)
    assert.equal('cellStates' in other, false)
  }
  for (const changes of [
    { cellId: 'home' },
    { options: ['take', 'take'] },
    { defaultId: 'other' },
  ]) {
    const invalid = { ...state, decision: { ...state.decision, ...changes } }
    assert.equal(
      play({ ...pending, state: invalid }, { type: 'choose', optionId: 'take' }).ok,
      false
    )
  }
  for (const action of [
    { type: 'choose', optionId: 'other' },
    { type: 'choose', optionId: 'take', cellId: 'home' },
    { type: 'roll' },
  ]) {
    assert.equal(play(pending, action).ok, false)
  }
  assert.equal(play(pending, { type: 'expire' }, 59).error.code, 'not-due')
  assert.equal(play(pending, { type: 'choose', optionId: 'take' }, 60).error.code, 'expired')
  assert.deepEqual(calls, [])
  const reply = play(pending, { type: 'choose', optionId: 'take' })
  assert.equal(reply.events[1].reason, 'cell-choice')
  assert.equal(reply.state.players[0].cash, 107)
  assert.deepEqual(reply.state.cellStates.gate, { total: 7 })
  assert.equal(play(pending, { type: 'expire' }, 60).ok, true)
  assert.deepEqual(calls, [
    ['gate', 'take'],
    ['gate', 'wait'],
  ])
})

test('reserved keys and invalid JSON are rejected before opening a match', () => {
  for (const key of ['property', 'empty', 'transfer']) {
    assert.equal(open({ gate: fee, [key]: fee }).ok, false)
    assert.equal(open(Object.defineProperty({ gate: fee }, key, { value: fee })).ok, false)
  }
  const deep = Array.from({ length: 5000 }).reduce((item) => [item], 0)
  const cycle = {}
  cycle.self = cycle
  for (const data of [deep, cycle, [undefined], { invalid: NaN }, () => 1, 1n]) {
    const invalid = { ...gate, config: { amount: 70, data } }
    assert.equal(open({ gate: fee }, { board: [start, empty, invalid] }).ok, false)
  }
})

test('bad outcomes discard the roll, crossing credit and private cell update together', () => {
  for (const effect of [
    { kind: 'bill', amount: -1 },
    { kind: 'move', targetId: 'missing', resolveLanding: true },
    { kind: 'draw', outcomes: [{ weight: 0, effect: { kind: 'finish' } }] },
    { ...choice, defaultId: 'other' },
    { ...choice, options: ['wait', 'wait'] },
  ]) {
    const rule = {
      ...fee,
      onChoice: assert.fail,
      onLand: () => ({ nextData: { count: 1 }, effect }),
    }
    const first = { ...fee, onPass: () => ({ kind: 'credit', amount: 3 }) }
    const game = open(
      { gate: rule, first },
      { board: [start, { ...gate, id: 'first', type: 'first' }, gate] }
    )
    const result = play(game)
    assert.equal(result.ok, false)
    assert.equal('events' in result, false)
  }
  const missingHandler = { ...fee, onLand: () => ({ effect: choice }) }
  assert.equal(play(open({ gate: missingHandler })).ok, false)
  const invalidPass = { ...fee, onPass: () => ({ kind: 'bill', amount: 1 }) }
  assert.equal(play(open({ gate: invalidPass }, { board: [start, gate, empty] })).ok, false)
  const badData = { ...fee, onLand: () => ({ nextData: [Infinity], effect: { kind: 'finish' } }) }
  assert.equal(play(open({ gate: badData })).ok, false)
})

test('a movement cycle or exhausted arrival bound rolls back the entire input', () => {
  const jump = {
    validate: () => true,
    onLand: ({ config }) => ({
      nextData: true,
      effect: { kind: 'move', targetId: config.targetId, resolveLanding: true },
    }),
  }
  for (const count of [2, 66]) {
    const chain = Array.from({ length: count }, (_, i) => ({
      type: 'jump',
      id: 'j' + i,
      config: { targetId: i + 1 < count ? 'j' + (i + 1) : count === 2 ? 'j0' : 'home' },
    }))
    const result = play(open({ jump }, { board: [start, empty, ...chain] }))
    assert.equal(result.ok, false)
    assert.equal('events' in result, false)
  }
})

test('a crossing can only supply an immediate credit or no effect', () => {
  const board = [start, gate, empty]
  for (const effect of [undefined, { kind: 'bill', amount: 5 }, { kind: 'credit', amount: -1 }]) {
    const game = open({ gate: { ...fee, onPass: () => effect } }, { board })
    assert.deepEqual(play(game), { ok: false, error: { code: 'invalid-state' } })
  }
  const game = open({ gate: { ...fee, onPass: () => null, onLand: assert.fail } }, { board })
  assert.equal(play(game).state.players[0].cash, 100)
})

test('mode data and options stay isolated across a choice and a follow-up move', () => {
  const data = { total: [4] }
  const options = ['go', 'stop']
  const board = [start, empty, gate, { ...gate, id: 'exit', type: 'exit' }]
  const source = {
    ...fee,
    onLand(ctx) {
      ctx.config.amount = 0
      return { nextData: data, effect: { kind: 'choice', options, defaultId: 'stop' } }
    },
    onChoice(ctx, optionId) {
      ctx.data.total[0] = 0
      return { effect: { kind: 'move', targetId: 'exit', resolveLanding: optionId === 'go' } }
    },
  }
  const game = open({ gate: source, exit: { ...fee, onPass: assert.fail } }, { board })
  const pending = { mode: game.mode, state: play(game).state }
  options[0] = 'other'
  data.total[0] = 100
  assert.deepEqual(pending.state.decision.options, ['go', 'stop'])
  assert.equal(pending.state.config.board[2].config.amount, 70)
  const moved = play(pending, { type: 'choose', optionId: 'go' })
  assert.deepEqual(
    moved.events.map((event) => event.type),
    ['cell-chosen', 'moved', 'bill-opened']
  )
  assert.deepEqual(moved.state.cellStates, { gate: { total: [4] } })
  assert.equal(moved.state.bill.cellId, 'exit')
  assert.equal(moved.state.move.bonusRoll, true)
  const stopped = play(pending, { type: 'expire' }, 60)
  assert.equal(stopped.state.players[0].position, 'exit')
  assert.equal(stopped.state.bill, null)
  assert.equal(stopped.state.decision.type, 'roll')
})

test('a cycle spanning a weighted draw and a built-in transfer consumes no random state', () => {
  const draw = {
    ...fee,
    onLand: () => ({
      nextData: 42,
      effect: {
        kind: 'draw',
        outcomes: [
          { weight: 2 ** 32, effect: { kind: 'move', targetId: 'back', resolveLanding: true } },
        ],
      },
    }),
  }
  const back = { id: 'back', type: 'transfer', targetId: 'gate', resolveLanding: true }
  const game = open({ gate: draw }, { board: [start, empty, gate, back] })
  assert.deepEqual(play(game), { ok: false, error: { code: 'invalid-state' } })
  assert.equal(game.state.randomState, 4)
  assert.equal('cellStates' in game.state, false)
})
