import assert from 'node:assert/strict'
import test from 'node:test'
import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import { classicMode, configurableClassicPreset } from '@open-monopoly/game-modes'

const setup = { matchId: 'cells', playerIds: ['A', 'B'] }

function command({ decision, revision }, action) {
  const { actorId, id } = decision
  return { kind: 'player', actorId, decisionId: id, expectedRevision: revision, action }
}

function play(mode, state, action) {
  const result = execute(mode, state, command(state, action), 1000 + state.revision)
  assert.equal(result.ok, true, result.error?.code)
  return result
}

function festival(seed) {
  const input = {
    ...setup,
    seed,
    preset: configurableClassicPreset,
    overrides: { boardId: 'festival' },
  }
  const result = createGame(classicMode, input, 0)
  assert.equal(result.ok, true)
  return result.state
}

test('a festival penalty opens a bank bill and holds a bonus roll until payment', () => {
  const due = play(classicMode, festival(12), { type: 'roll' }).state
  assert.equal(due.move.bonusRoll, true)
  assert.equal(due.decision.type, 'payment')
  assert.deepEqual(due.bill, {
    id: due.decision.billId,
    reason: 'cell',
    cellId: 'fine',
    debtorId: 'A',
    creditorId: null,
    assessedAmount: 25,
  })
  assert.equal(due.players[0].cash, 200)
  const paid = play(classicMode, JSON.parse(JSON.stringify(due)), { type: 'pay' }).state
  assert.deepEqual(
    paid.players.map((player) => player.cash),
    [175, 200]
  )
  assert.equal(paid.bill, null)
  assert.equal(paid.decision.type, 'roll')
  assert.equal(paid.decision.actorId, 'A')
})

test('the raffle uses the next draw after both dice and resolves each weight boundary', () => {
  // All four seeds roll nine, then draw 0, 1, 2 and 3 respectively.
  for (const [seed, outcome] of [
    [0, 'credit'],
    [72, 'credit'],
    [45, 'bill'],
    [29, 'move'],
  ]) {
    const opened = festival(seed)
    const result = play(classicMode, opened, { type: 'roll' })
    assert.deepEqual(
      result,
      play(classicMode, JSON.parse(JSON.stringify(opened)), { type: 'roll' })
    )
    const { state, events } = result
    assert.equal(state.randomState, 3668340011 + seed)
    assert.equal(events.find((event) => event.type === 'moved').to, 'raffle')
    assert.deepEqual(events[2], {
      type: 'chance-drawn',
      playerId: 'A',
      cellId: 'raffle',
      index: ['credit', 'bill', 'move'].indexOf(outcome),
    })
    if (outcome === 'credit') {
      assert.equal(state.players[0].cash, 230)
      assert.equal(state.decision.actorId, 'B')
      assert.equal(events.find((event) => event.type === 'cash-credited').reason, 'cell-landing')
    } else if (outcome === 'bill') {
      assert.equal(state.decision.type, 'payment')
      assert.equal(state.bill.cellId, 'raffle')
      assert.equal(state.bill.assessedAmount, 15)
    } else {
      assert.equal(state.players[0].position, 'park')
      assert.equal(state.decision.type, 'purchase')
      assert.equal(state.decision.propertyId, 'park')
    }
  }
})

test('penalties, draw weights and destinations are validated before the first roll', () => {
  const finish = { kind: 'finish' }
  const missing = { kind: 'move', targetId: 'missing', resolveLanding: true }
  for (const [type, config] of [
    ['penalty', { amount: 0 }],
    ['penalty', { amount: 1.5 }],
    ['chance', { outcomes: [] }],
    ['chance', { outcomes: [{ weight: 0, effect: finish }] }],
    ['chance', { outcomes: [{ weight: 1.5, effect: finish }] }],
    ['chance', { outcomes: [{ weight: 1, effect: missing }] }],
    ['chance', { outcomes: [{ weight: 1, effect: { ...missing, targetId: 'test' } }] }],
    [
      'chance',
      {
        outcomes: [
          { weight: 2 ** 32, effect: finish },
          { weight: 1, effect: finish },
        ],
      },
    ],
    ['chance', { outcomes: [{ weight: 1, effect: { kind: 'bill', amount: 0 } }] }],
  ]) {
    const board = [
      { id: 'start', type: 'start' },
      { id: 'test', type, config },
    ]
    const preset = { config: { board, startingCash: 100 }, editable: [] }
    assert.deepEqual(createGame(classicMode, { ...setup, seed: 1, preset }, 0), {
      ok: false,
      error: { code: 'invalid-config', field: 'board' },
    })
  }
})

const savingsMode = {
  ...classicMode,
  id: 'savings',
  version: 1,
  cells: {
    ...classicMode.cells,
    savings: {
      validate(config) {
        return Number.isSafeInteger(config?.initial) && config.initial > 0
      },
      onLand({ config, data }) {
        return {
          nextData: data ?? config.initial,
          effect: { kind: 'choice', options: ['take', 'leave'], defaultId: 'leave' },
        }
      },
      onChoice({ data }, optionId) {
        if (optionId === 'leave') {
          return { nextData: data + 5, effect: { kind: 'finish' } }
        }
        return { nextData: 0, effect: { kind: 'credit', amount: data } }
      },
    },
  },
}

const savingsSetup = {
  ...setup,
  seed: 48,
  preset: {
    config: {
      startingCash: 100,
      timers: configurableClassicPreset.config.timers,
      board: [
        { id: 'start', type: 'start' },
        { id: 'east', type: 'savings', config: { initial: 10 } },
        { id: 'west', type: 'savings', config: { initial: 30 } },
      ],
    },
    editable: [],
  },
}

test('two savings cells grow independently and a restored choice pays out once', () => {
  assert.equal(createGame(classicMode, savingsSetup, 0).ok, false)
  const opened = createGame(savingsMode, savingsSetup, 0)
  assert.equal(opened.ok, true)
  let state = opened.state
  for (const cellId of ['east', 'west']) {
    const choice = play(savingsMode, state, { type: 'roll' }).state
    assert.equal(choice.decision.cellId, cellId)
    state = play(savingsMode, choice, { type: 'choose', optionId: 'leave' }).state
  }
  assert.deepEqual(state.cellStates, { east: 15, west: 35 })
  const pending = play(savingsMode, state, { type: 'roll' }).state
  const restored = JSON.parse(JSON.stringify(pending))
  const view = getPlayerView(savingsMode, restored, 'A')
  assert.equal(view.decision.type, 'cell-choice')
  assert.equal(view.decision.cellId, 'east')
  assert.equal('cellStates' in view, false)
  assert.deepEqual(view.legalActions, [
    { type: 'choose', optionId: 'take' },
    { type: 'choose', optionId: 'leave' },
  ])
  const input = command(restored, { type: 'choose', optionId: 'take' })
  const result = execute(savingsMode, restored, input, 2000)
  assert.equal(result.ok, true)
  assert.deepEqual(result, execute(savingsMode, pending, input, 2000))
  assert.equal(result.state.players[0].cash, 115)
  assert.deepEqual(result.state.cellStates, { east: 0, west: 35 })
  assert.equal(result.state.decision.actorId, 'A')
  assert.equal(result.state.decision.type, 'roll')
  assert.deepEqual(execute(savingsMode, result.state, input, 2001), {
    ok: false,
    error: { code: 'stale-revision' },
  })
})

test('a choice timeout applies the declared default on the original cell', () => {
  const opened = createGame(savingsMode, savingsSetup, 0)
  const pending = play(savingsMode, opened.state, { type: 'roll' }).state
  const { id, deadlineMs } = pending.decision
  assert.equal(deadlineMs, 21_000)
  const timeout = { kind: 'expire', decisionId: id, deadlineMs }
  const expired = execute(savingsMode, pending, timeout, deadlineMs)
  assert.equal(expired.ok, true)
  assert.deepEqual(expired.state.cellStates, { east: 15 })
  assert.equal(expired.state.players[0].cash, 100)
  assert.equal(expired.state.decision.actorId, 'B')
})
