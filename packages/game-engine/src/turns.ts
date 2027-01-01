import type { CellId } from './board.js'
import { settleBill } from './economy.js'
import { expireMortgages, getLiquidation } from './properties.js'
import type {
  DecisionData,
  GameEvent,
  Mode,
  PlayingState,
  Result,
  RuleError,
  Turn,
} from './game.js'

export type DoubleContext = Turn & {
  readonly dice: readonly [number, number]
  readonly round: number
  readonly position: CellId
}

export type DoubleOutcome =
  | { readonly kind: 'bonus-roll' }
  | { readonly kind: 'end-turn' }
  | { readonly kind: 'eliminate' }
  | { readonly kind: 'go-to-jail'; readonly targetId: CellId }
  | { readonly kind: 'move'; readonly targetId: CellId; readonly resolveLanding: boolean }

export function decisionId(sequence: number): string {
  return `decision-${sequence}`
}

export function openRoll(
  state: Omit<PlayingState, 'decision' | 'move' | 'bill'>,
  nowMs: number,
  events: GameEvent[] = []
): Result {
  const { ownerId, consecutiveDoubles } = state.turn
  if (consecutiveDoubles > 0) {
    events.push({ type: 'bonus-roll-granted', playerId: ownerId, consecutiveDoubles })
  } else {
    events.push({ type: 'turn-started', playerId: ownerId, round: state.round })
  }
  return openDecision({ ...state, move: null, bill: null }, { type: 'roll' }, nowMs, events)
}

export function openDecision(
  state: Omit<PlayingState, 'decision'>,
  data: DecisionData,
  nowMs: number,
  events: GameEvent[],
  actorId = state.turn.ownerId
): Result {
  const decisionSequence = state.decisionSequence + 1
  if (!Number.isSafeInteger(decisionSequence)) {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  const durationMs = state.config.timers?.[data.type] ?? null
  const deadlineMs = durationMs === null ? null : nowMs + durationMs
  if (deadlineMs !== null && !Number.isSafeInteger(deadlineMs)) {
    return { ok: false, error: { code: 'invalid-config', field: 'nowMs' } }
  }
  return {
    ok: true,
    state: {
      ...state,
      decisionSequence,
      decision: {
        ...data,
        id: decisionId(decisionSequence),
        actorId,
        deadlineMs,
      },
    },
    events,
  }
}

export function getRollOutcome(
  mode: Mode,
  state: PlayingState,
  seat: number,
  dice: readonly [number, number]
): DoubleOutcome | RuleError {
  if (dice[0] !== dice[1]) {
    return { kind: 'end-turn' }
  }
  const consecutiveDoubles = state.turn.consecutiveDoubles + 1
  if (!Number.isSafeInteger(consecutiveDoubles)) {
    return { code: 'invalid-state' }
  }
  if (!mode.onDouble) {
    return { kind: 'bonus-roll' }
  }
  const outcome = mode.onDouble({
    ownerId: state.turn.ownerId,
    consecutiveDoubles,
    dice: [...dice],
    round: state.round,
    position: state.players[seat].position,
  })
  switch (outcome?.kind) {
    case 'bonus-roll':
    case 'end-turn':
    case 'eliminate':
      return { kind: outcome.kind }
    case 'move':
      if (typeof outcome.resolveLanding !== 'boolean') {
        return { code: 'wrong-mode' }
      }
      return { kind: 'move', targetId: outcome.targetId, resolveLanding: outcome.resolveLanding }
    case 'go-to-jail':
      return { kind: 'go-to-jail', targetId: outcome.targetId }
    default:
      return { code: 'wrong-mode' }
  }
}

export function eliminatePlayer(
  mode: Mode,
  state: PlayingState,
  seat: number,
  nowMs: number,
  events: GameEvent[]
): Result {
  const debtor = state.players[seat]
  const liquidation = getLiquidation(state, seat, state.bill)
  if (!liquidation) {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  const { amount, cash, settlement } = liquidation
  if (amount > 0) {
    events.push({ type: 'assets-liquidated', playerId: debtor.id, amount })
  }
  if (settlement) {
    state = settleBill(state, seat, settlement, events)
  } else if (amount > 0) {
    state = { ...state, players: state.players.with(seat, { ...debtor, cash }) }
  }
  const player = state.players[seat]
  const properties = { ...state.properties }
  for (const [propertyId, property] of Object.entries(properties)) {
    if (property.ownerId === player.id) {
      properties[propertyId] = { ownerId: null }
      events.push({ type: 'property-released', propertyId, playerId: player.id })
    }
  }
  const players = state.players.with(seat, { ...player, status: 'eliminated', skipNextTurn: false })
  events.push({ type: 'player-eliminated', playerId: player.id })
  const active = players.filter((player) => player.status === 'active').map((player) => player.id)
  const winnerId = mode.getWinner
    ? mode.getWinner([...active])
    : active.length === 1
      ? active[0]
      : null
  if (winnerId !== null) {
    if (!active.includes(winnerId)) {
      return { ok: false, error: { code: 'wrong-mode' } }
    }
    events.push({ type: 'game-finished', winnerId })
    return {
      ok: true,
      state: {
        ...state,
        players,
        properties,
        move: null,
        bill: null,
        status: 'finished',
        result: { winnerId },
        turn: null,
        decision: null,
      },
      events,
    }
  }
  if (active.length < 2) {
    return { ok: false, error: { code: 'wrong-mode' } }
  }
  return nextTurn({ ...state, players, properties }, seat, nowMs, events)
}

export function nextTurn(
  state: PlayingState,
  seat: number,
  nowMs: number,
  events: GameEvent[]
): Result {
  const players = [...state.players]
  let round = state.round
  let properties = state.properties
  // One pass consumes all pending skips. A second can reach the first active seat again.
  for (let offset = 1; offset <= players.length * 2; offset++) {
    const index = (seat + offset) % players.length
    if (index === 0) {
      round++
      if (!Number.isSafeInteger(round)) {
        return { ok: false, error: { code: 'invalid-state' } }
      }
      properties = expireMortgages(properties, round, events)
    }
    const player = players[index]
    if (player.status === 'eliminated') {
      continue
    }
    if (player.skipNextTurn) {
      players[index] = { ...player, skipNextTurn: false }
      events.push({ type: 'turn-skipped', playerId: player.id, round })
      continue
    }
    const turn = { ownerId: player.id, consecutiveDoubles: 0 }
    return openRoll({ ...state, players, properties, round, turn }, nowMs, events)
  }
  return { ok: false, error: { code: 'invalid-state' } }
}

export function finishMove(
  state: PlayingState,
  seat: number,
  nowMs: number,
  events: GameEvent[]
): Result {
  if (state.move?.bonusRoll && state.players[seat].status === 'active') {
    const turn = {
      ownerId: state.turn.ownerId,
      consecutiveDoubles: state.turn.consecutiveDoubles + 1,
    }
    return openRoll({ ...state, turn }, nowMs, events)
  }
  return nextTurn(state, seat, nowMs, events)
}
