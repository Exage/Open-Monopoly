import {
  isProperty,
  isTransfer,
  traceDirectMovement,
  traceMovement,
  type Cell,
  type CellId,
  type Movement,
} from './board.js'
import {
  cellContext,
  cellRule,
  drawEffect,
  isValidOutcome,
  isValidPass,
  type CellOutcome,
} from './cells.js'
import { credit, propertyLanding, type Bill } from './economy.js'
import type { GameEvent, Mode, PlayerId, PlayingState, Result } from './game.js'
import { getLiquidation } from './properties.js'
import { rollDice } from './random.js'
import { eliminatePlayer, finishMove, getRollOutcome, openDecision } from './turns.js'

type CreditReason =
  'lap-income' | 'start-landing-bonus' | 'cell-pass' | 'cell-landing' | 'cell-choice'

export type LandingEvent = { readonly playerId: PlayerId } & (
  | ({ readonly type: 'moved' } & Movement)
  | { readonly type: 'cell-passed'; readonly cellId: CellId }
  | { readonly type: 'cash-credited'; readonly reason: CreditReason; readonly amount: number }
  | { readonly type: 'chance-drawn'; readonly cellId: CellId; readonly index: number }
  | { readonly type: 'cell-choice-opened'; readonly cellId: CellId }
  | { readonly type: 'cell-chosen'; readonly cellId: CellId; readonly optionId: string }
)

const MAX_ARRIVALS = 64

function invalidState(): Result {
  return { ok: false, error: { code: 'invalid-state' } }
}

function grant(
  state: PlayingState,
  seat: number,
  reason: CreditReason,
  amount: number,
  events: GameEvent[]
): PlayingState | null {
  const player = state.players[seat]
  const cash = credit(player.cash, amount)
  if (cash === null) {
    return null
  }
  if (amount === 0) {
    return state
  }
  events.push({ type: 'cash-credited', playerId: player.id, reason, amount })
  return { ...state, players: state.players.with(seat, { ...player, cash }) }
}

function movePlayer(
  state: PlayingState,
  seat: number,
  move: Movement,
  events: GameEvent[]
): PlayingState {
  const player = state.players[seat]
  events.push({ type: 'moved', playerId: player.id, ...move })
  return { ...state, players: state.players.with(seat, { ...player, position: move.to }) }
}

function crossCells(
  mode: Mode,
  state: PlayingState,
  seat: number,
  move: Movement,
  events: GameEvent[]
): PlayingState | null {
  const { board, lapIncome = 0 } = state.config
  const start = board.find((cell) => cell.type === 'start')
  if (!start) {
    return null
  }
  const crossings = move.to === start.id ? [...move.passed, move.to] : move.passed
  for (const id of crossings) {
    const cell = board.find((cell) => cell.id === id)
    if (!cell) {
      return null
    }
    if (cell === start && move.direction === 'forward') {
      const paid = grant(state, seat, 'lap-income', lapIncome, events)
      if (!paid) {
        return null
      }
      state = paid
    }
    const rule = cellRule(mode.cells, cell.type)
    if (rule?.onPass) {
      events.push({ type: 'cell-passed', playerId: state.turn.ownerId, cellId: id })
      const effect = rule.onPass(cellContext(state, cell))
      if (!isValidPass(effect)) {
        return null
      }
      if (effect) {
        const paid = grant(state, seat, 'cell-pass', effect.amount, events)
        if (!paid) {
          return null
        }
        state = paid
      }
    }
  }
  return state
}

function openBill(
  mode: Mode,
  state: PlayingState,
  seat: number,
  bill: Bill,
  nowMs: number,
  events: GameEvent[]
): Result {
  if (!getLiquidation(state, seat, bill)) {
    return invalidState()
  }
  if (state.players[seat].cash < bill.assessedAmount && mode.canSurrender?.('payment') !== true) {
    return { ok: false, error: { code: 'wrong-mode' } }
  }
  events.push({ type: 'bill-opened', bill: { ...bill } })
  return openDecision({ ...state, bill }, { type: 'payment', billId: bill.id }, nowMs, events)
}

function resolveLanding(
  mode: Mode,
  state: PlayingState,
  seat: number,
  cell: Cell,
  nowMs: number,
  events: GameEvent[],
  optionId?: string
): Result {
  const { board } = state.config
  const playerId = state.turn.ownerId
  const visited = new Set<CellId>()
  // Built-in transfers and mode moves share one budget for this input.
  while (visited.size < MAX_ARRIVALS && !visited.has(cell.id)) {
    const cellId = cell.id
    visited.add(cellId)
    if (isProperty(cell)) {
      const prompt = propertyLanding(mode, state, cell)
      if ('code' in prompt) {
        return { ok: false, error: prompt }
      }
      if (prompt.type === 'purchase') {
        const { propertyId, price } = prompt
        events.push({ type: 'purchase-offered', playerId, propertyId, price })
        return openDecision(state, prompt, nowMs, events)
      }
      if (prompt.type === 'payment') {
        return openBill(mode, state, seat, prompt.bill, nowMs, events)
      }
      return finishMove(state, seat, nowMs, events)
    }

    let effect: CellOutcome['effect']
    if (isTransfer(cell)) {
      effect = { kind: 'move', targetId: cell.targetId, resolveLanding: cell.resolveLanding }
    } else {
      const rule = cellRule(mode.cells, cell.type)
      if (!rule) {
        return cell.type === 'empty' || cell.type === 'start'
          ? finishMove(state, seat, nowMs, events)
          : invalidState()
      }
      const ctx = cellContext(state, cell)
      const outcome = optionId === undefined ? rule.onLand(ctx) : rule.onChoice?.(ctx, optionId)
      const validTarget = (id: CellId) => id !== cellId && board.some((item) => item.id === id)
      if (!outcome || !isValidOutcome(outcome, rule, validTarget)) {
        return invalidState()
      }
      if (outcome.nextData !== undefined) {
        state = {
          ...state,
          cellStates: { ...state.cellStates, [cellId]: structuredClone(outcome.nextData) },
        }
      }
      effect = outcome.effect
      if (effect.kind === 'draw') {
        const draw = drawEffect(state.randomState, effect.outcomes)
        state = { ...state, randomState: draw.randomState }
        events.push({ type: 'chance-drawn', cellId, playerId, index: draw.index })
        effect = draw.effect
      }
    }

    switch (effect.kind) {
      case 'finish':
        return finishMove(state, seat, nowMs, events)
      case 'credit': {
        const reason =
          optionId !== undefined
            ? 'cell-choice'
            : cell.type === 'start'
              ? 'start-landing-bonus'
              : 'cell-landing'
        const paid = grant(state, seat, reason, effect.amount, events)
        return paid ? finishMove(paid, seat, nowMs, events) : invalidState()
      }
      case 'skip-next-turn': {
        const player = state.players[seat]
        if (!player.skipNextTurn) {
          state = { ...state, players: state.players.with(seat, { ...player, skipNextTurn: true }) }
          events.push({ type: 'turn-skip-scheduled', playerId })
        }
        return finishMove(state, seat, nowMs, events)
      }
      case 'bill':
        return openBill(
          mode,
          state,
          seat,
          {
            id: 'bill-' + (state.decisionSequence + 1),
            reason: 'cell',
            cellId,
            debtorId: playerId,
            creditorId: null,
            assessedAmount: effect.amount,
          },
          nowMs,
          events
        )
      case 'choice': {
        const { options, defaultId } = effect
        events.push({ type: 'cell-choice-opened', playerId, cellId })
        return openDecision(
          state,
          { type: 'cell-choice', cellId, options: [...options], defaultId },
          nowMs,
          events
        )
      }
      case 'move': {
        const { targetId, resolveLanding } = effect
        const target = board.find((item) => item.id === targetId)
        if (!target || targetId === cellId || typeof resolveLanding !== 'boolean') {
          return invalidState()
        }
        state = movePlayer(state, seat, traceDirectMovement(cellId, targetId), events)
        if (!resolveLanding) {
          return finishMove(state, seat, nowMs, events)
        }
        cell = target
        optionId = undefined
        break
      }
    }
  }
  return invalidState()
}

export function choose(
  mode: Mode,
  state: PlayingState,
  seat: number,
  fromIndex: number,
  optionId: string,
  nowMs: number
): Result {
  const cell = state.config.board[fromIndex]
  const events: GameEvent[] = [
    { type: 'cell-chosen', playerId: state.turn.ownerId, cellId: cell.id, optionId },
  ]
  return resolveLanding(mode, state, seat, cell, nowMs, events, optionId)
}

export function roll(
  mode: Mode,
  state: PlayingState,
  seat: number,
  fromIndex: number,
  nowMs: number
): Result {
  const player = state.players[seat]
  const playerId = player.id
  const { board } = state.config
  const { dice, randomState } = rollDice(state.randomState)
  const outcome = getRollOutcome(mode, state, seat, dice)
  if ('code' in outcome) {
    return { ok: false, error: outcome }
  }
  const events: GameEvent[] = [{ type: 'dice-rolled', playerId, dice }]
  state = { ...state, randomState }
  if (outcome.kind === 'eliminate') {
    return eliminatePlayer(mode, state, seat, nowMs, events)
  }

  const direct = outcome.kind === 'move' || outcome.kind === 'go-to-jail'
  const move = direct
    ? traceDirectMovement(player.position, outcome.targetId)
    : traceMovement(board, fromIndex, dice[0] + dice[1], mode.rollDirection)
  const target = board.find((cell) => cell.id === move.to)
  if (!target) {
    return { ok: false, error: { code: 'wrong-mode' } }
  }
  state = movePlayer(state, seat, move, events)
  state = {
    ...state,
    move: { dice: [...dice], direction: move.direction, bonusRoll: outcome.kind === 'bonus-roll' },
  }
  if (direct) {
    if (outcome.kind === 'go-to-jail') {
      events.push({ type: 'sent-to-jail', playerId, cellId: target.id })
      return finishMove(state, seat, nowMs, events)
    }
    if (!outcome.resolveLanding) {
      return finishMove(state, seat, nowMs, events)
    }
  } else {
    const crossed = crossCells(mode, state, seat, move, events)
    if (!crossed) {
      return invalidState()
    }
    state = crossed
  }
  return resolveLanding(mode, state, seat, target, nowMs, events)
}
