import { copyCell, traceDirectMovement, traceMovement } from './board.js'
import type { Board, CellId, Movement, RollDirection, Route } from './board.js'
import type { CellRule } from './cells.js'
import {
  isValidTimers,
  resolveConfig,
  type GameConfig,
  type Preset,
  type RoomSettings,
} from './config.js'
import {
  credit,
  dealProperties,
  getSettlement,
  isValidAmount,
  propertyLanding,
  resolvePurchase,
  settleBill,
} from './economy.js'
import type {
  Bill,
  Properties,
  PropertyContext,
  PropertyOutcome,
  EconomyEvent,
  Settlement,
} from './economy.js'
import { collectUniqueIds, isValidId } from './ids.js'
import { isValidRandomState, rollDice } from './random.js'
import {
  decisionId,
  eliminatePlayer,
  getRollOutcome,
  nextTurn,
  openDecision,
  openRoll,
} from './turns.js'
import type { DoubleContext, DoubleOutcome } from './turns.js'

export type PlayerId = string
export type TimeoutOutcome = 'eliminate' | 'decline'

export type Mode = {
  readonly id: string
  readonly version: number
  readonly rollDirection?: RollDirection
  readonly onDouble?: (context: DoubleContext) => DoubleOutcome
  readonly onProperty?: (context: PropertyContext) => PropertyOutcome
  readonly onTimeout?: (decision: Decision['type']) => TimeoutOutcome
  readonly canSurrender?: (decision: Decision['type']) => boolean
  readonly getWinner?: (activePlayerIds: readonly PlayerId[]) => PlayerId | null
  readonly cells?: { readonly start?: CellRule }
}

export type Setup = {
  readonly matchId: string
  readonly playerIds: readonly PlayerId[]
  readonly seed: number
  readonly preset: Preset
  readonly overrides?: RoomSettings
}

export type Player = {
  readonly id: PlayerId
  readonly status: 'active' | 'eliminated'
  readonly skipNextTurn: boolean
  readonly cash: number
  readonly position: CellId
}

export type Turn = {
  readonly ownerId: PlayerId
  readonly consecutiveDoubles: number
}

export type Move = {
  readonly dice: readonly [number, number]
  readonly direction: Movement['direction']
  readonly bonusRoll: boolean
}

export type DecisionData =
  | { readonly type: 'roll' }
  | { readonly type: 'purchase'; readonly propertyId: CellId; readonly price: number }
  | { readonly type: 'payment'; readonly billId: string }

export type Decision = DecisionData & {
  readonly id: string
  readonly actorId: PlayerId
  readonly deadlineMs: number | null
}

type MatchPhase =
  | { readonly status: 'playing'; readonly turn: Turn; readonly decision: Decision }
  | {
      readonly status: 'finished'
      readonly turn: null
      readonly decision: null
      readonly result: { readonly winnerId: PlayerId }
    }

type MatchData = MatchPhase & {
  readonly matchId: string
  readonly revision: number
  readonly players: readonly Player[]
  readonly properties: Properties
  readonly move: Move | null
  readonly bill: Bill | null
  readonly round: number
}

export type GameState = MatchData & {
  readonly modeId: Mode['id']
  readonly modeVersion: Mode['version']
  readonly config: GameConfig
  readonly decisionSequence: number
  readonly randomState: number
}

export type PlayingState = Extract<GameState, { status: 'playing' }>

export type Action =
  | { readonly type: 'roll' }
  | { readonly type: 'buy' }
  | { readonly type: 'decline' }
  | { readonly type: 'pay' }
  | { readonly type: 'surrender' }

export type PlayerView = MatchData & {
  readonly board: Board
  readonly legalActions: readonly Action[]
}

export type Input =
  | {
      readonly kind: 'player'
      readonly actorId: PlayerId
      readonly expectedRevision: number
      readonly decisionId: string
      readonly action: Action
    }
  | { readonly kind: 'expire'; readonly decisionId: string; readonly deadlineMs: number }

type CreditReason = 'lap-income' | 'start-landing-bonus'

export type GameEvent =
  | EconomyEvent
  | { readonly type: 'turn-started'; readonly playerId: PlayerId; readonly round: number }
  | { readonly type: 'player-eliminated'; readonly playerId: PlayerId }
  | { readonly type: 'game-finished'; readonly winnerId: PlayerId }
  | { readonly type: 'sent-to-jail'; readonly playerId: PlayerId; readonly cellId: CellId }
  | { readonly type: 'turn-skipped'; readonly playerId: PlayerId; readonly round: number }
  | { readonly type: 'turn-skip-scheduled'; readonly playerId: PlayerId }
  | {
      readonly type: 'bonus-roll-granted'
      readonly playerId: PlayerId
      readonly consecutiveDoubles: number
    }
  | {
      readonly type: 'dice-rolled'
      readonly playerId: PlayerId
      readonly dice: readonly [number, number]
    }
  | ({ readonly type: 'moved'; readonly playerId: PlayerId } & Movement)
  | {
      readonly type: 'cash-credited'
      readonly playerId: PlayerId
      readonly reason: CreditReason
      readonly amount: number
    }

type ConfigField = keyof Setup | keyof GameConfig | keyof RoomSettings | 'nowMs'

export type RuleError =
  | { readonly code: 'invalid-config'; readonly field: ConfigField }
  | { readonly code: 'invalid-state' }
  | { readonly code: 'wrong-mode' }
  | { readonly code: 'finished' }
  | { readonly code: 'stale-revision' }
  | { readonly code: 'stale-decision' }
  | { readonly code: 'not-due' }
  | { readonly code: 'expired' }
  | { readonly code: 'wrong-actor' }
  | { readonly code: 'illegal-action' }
  | { readonly code: 'insufficient-funds' }

export type Result =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: RuleError }

function invalidConfig(field: ConfigField): Result {
  return { ok: false, error: { code: 'invalid-config', field } }
}

function isValidTime(nowMs: number): boolean {
  return Number.isSafeInteger(nowMs) && nowMs >= 0
}

function isValidMode(mode: Mode): boolean {
  const startRule = mode?.cells?.start
  return (
    isValidId(mode?.id) &&
    Number.isSafeInteger(mode.version) &&
    mode.version >= 0 &&
    (mode.onDouble === undefined || typeof mode.onDouble === 'function') &&
    (mode.onProperty === undefined || typeof mode.onProperty === 'function') &&
    (mode.onTimeout === undefined || typeof mode.onTimeout === 'function') &&
    (mode.canSurrender === undefined || typeof mode.canSurrender === 'function') &&
    (mode.getWinner === undefined || typeof mode.getWinner === 'function') &&
    (startRule === undefined ||
      (typeof startRule?.validate === 'function' && typeof startRule.onLand === 'function')) &&
    (mode.rollDirection === undefined ||
      mode.rollDirection === 'forward' ||
      mode.rollDirection === 'backward')
  )
}

function supportsTimers(mode: Mode, config: GameConfig): boolean {
  return (
    !!mode.onTimeout || !config.timers || Object.values(config.timers).every((ms) => ms === null)
  )
}

export function createGame(mode: Mode, setup: Setup, nowMs: number): Result {
  if (!isValidMode(mode)) {
    return { ok: false, error: { code: 'wrong-mode' } }
  }
  if (!isValidTime(nowMs)) {
    return invalidConfig('nowMs')
  }
  if (!isValidId(setup?.matchId)) {
    return invalidConfig('matchId')
  }

  const { matchId, playerIds, seed, preset, overrides } = setup
  if (!collectUniqueIds(playerIds)) {
    return invalidConfig('playerIds')
  }
  if (!isValidRandomState(seed)) {
    return invalidConfig('seed')
  }
  const resolved = resolveConfig(preset, overrides, playerIds.length, mode.cells?.start)
  if ('field' in resolved) {
    return invalidConfig(resolved.field)
  }
  const { config, startId, propertyIds } = resolved
  if (!supportsTimers(mode, config)) {
    return { ok: false, error: { code: 'wrong-mode' } }
  }
  const { startingOwnership } = config
  const count = startingOwnership?.kind === 'random-per-player' ? startingOwnership.count : 0
  const deal = dealProperties(propertyIds, playerIds, count, seed)
  if (!deal) {
    return invalidConfig('startingOwnership')
  }

  return openRoll(
    {
      matchId,
      revision: 0,
      modeId: mode.id,
      modeVersion: mode.version,
      config,
      players: playerIds.map((id) => ({
        id,
        status: 'active',
        skipNextTurn: false,
        cash: config.startingCash,
        position: startId,
      })),
      properties: deal.properties,
      round: 1,
      turn: { ownerId: playerIds[0], consecutiveDoubles: 0 },
      decisionSequence: 0,
      randomState: deal.randomState,
      status: 'playing',
    },
    nowMs
  )
}

function matchesMode(mode: Mode, state: GameState): boolean {
  return (
    isValidMode(mode) &&
    mode.id === state.modeId &&
    mode.version === state.modeVersion &&
    supportsTimers(mode, state.config)
  )
}

type CheckedDecision = {
  ok: true
  seat: number
  fromIndex: number
  legalActions: Action[]
  settlement: Settlement | null
}

function isValidMove(move: Move): boolean {
  return (
    Array.isArray(move?.dice) &&
    move.dice.length === 2 &&
    move.dice.every((die) => Number.isInteger(die) && die >= 1 && die <= 6) &&
    (move.direction === 'forward' ||
      move.direction === 'backward' ||
      move.direction === 'direct') &&
    typeof move.bonusRoll === 'boolean' &&
    (!move.bonusRoll || (move.direction !== 'direct' && move.dice[0] === move.dice[1]))
  )
}

function isValidDeadline({ config, decision }: PlayingState): boolean {
  const timers = config.timers ?? null
  if (!isValidTimers(timers)) {
    return false
  }
  const duration = timers?.[decision.type] ?? null
  const { deadlineMs } = decision
  if (duration === null) {
    return deadlineMs === null
  }
  return deadlineMs !== null && Number.isSafeInteger(deadlineMs) && deadlineMs >= duration
}

function checkDecision(
  mode: Mode,
  state: PlayingState,
  actorId: PlayerId
): CheckedDecision | { ok: false; error: RuleError } {
  const { decision, bill, move } = state
  const seat = state.players.findIndex((player) => player.id === actorId)
  const player = state.players[seat]
  if (
    actorId !== decision?.actorId ||
    actorId !== state.turn.ownerId ||
    player?.status !== 'active'
  ) {
    return { ok: false, error: { code: 'wrong-actor' } }
  }

  const fromIndex = state.config.board.findIndex((cell) => cell.id === player.position)
  const { lapIncome = 0 } = state.config
  if (
    fromIndex === -1 ||
    !isValidAmount(lapIncome) ||
    !Number.isSafeInteger(state.round) ||
    state.round < 1 ||
    !Number.isSafeInteger(state.turn.consecutiveDoubles) ||
    state.turn.consecutiveDoubles < 0 ||
    !Number.isSafeInteger(state.decisionSequence) ||
    state.decisionSequence < 1 ||
    decision.id !== decisionId(state.decisionSequence) ||
    !isValidDeadline(state) ||
    (decision.type === 'roll') !== (move === null) ||
    (decision.type === 'payment') !== (bill !== null) ||
    (move !== null && !isValidMove(move)) ||
    state.players.some(
      (player) =>
        (player.status !== 'active' && player.status !== 'eliminated') ||
        !isValidAmount(player.cash) ||
        typeof player.skipNextTurn !== 'boolean'
    ) ||
    !isValidRandomState(state.randomState) ||
    !Number.isSafeInteger(state.revision + 1)
  ) {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  const legalActions: Action[] = []
  let settlement = null
  const cell = state.config.board[fromIndex]
  switch (decision.type) {
    case 'roll':
      legalActions.push({ type: 'roll' })
      break
    case 'purchase':
      if (
        cell.type !== 'property' ||
        cell.id !== decision.propertyId ||
        state.properties[cell.id]?.ownerId !== null ||
        !isValidAmount(decision.price) ||
        decision.price !== cell.price
      ) {
        return { ok: false, error: { code: 'invalid-state' } }
      }
      if (player.cash >= decision.price) {
        legalActions.push({ type: 'buy' })
      }
      legalActions.push({ type: 'decline' })
      break
    case 'payment':
      if (!bill || cell.type !== 'property' || !isValidId(bill.id) || decision.billId !== bill.id) {
        return { ok: false, error: { code: 'invalid-state' } }
      }
      settlement = getSettlement(state, seat, bill)
      if (!settlement) {
        return { ok: false, error: { code: 'invalid-state' } }
      }
      if (settlement.paidAmount === bill.assessedAmount) {
        legalActions.push({ type: 'pay' })
      }
      break
    default:
      return { ok: false, error: { code: 'invalid-state' } }
  }
  if (mode.canSurrender?.(decision.type) === true) {
    legalActions.push({ type: 'surrender' })
  }
  return { ok: true, seat, fromIndex, legalActions, settlement }
}

function publicDecision(decision: Decision): Decision {
  const { id, actorId, deadlineMs, type } = decision
  switch (type) {
    case 'roll':
      return { id, actorId, deadlineMs, type }
    case 'purchase':
      return {
        id,
        actorId,
        deadlineMs,
        type,
        propertyId: decision.propertyId,
        price: decision.price,
      }
    case 'payment':
      return { id, actorId, deadlineMs, type, billId: decision.billId }
  }
}

function publicBill(bill: Bill | null): Bill | null {
  if (!bill) {
    return null
  }
  const { id, reason, propertyId, debtorId, creditorId, assessedAmount } = bill
  return { id, reason, propertyId, debtorId, creditorId, assessedAmount }
}

export function getPlayerView(mode: Mode, state: GameState, viewer: PlayerId | null): PlayerView {
  if (!matchesMode(mode, state)) {
    throw new Error('wrong-mode')
  }
  const { move } = state
  const view = {
    matchId: state.matchId,
    revision: state.revision,
    round: state.round,
    board: state.config.board.map(copyCell),
    properties: Object.fromEntries(
      Object.entries(state.properties).map(([id, { ownerId }]) => [id, { ownerId }])
    ),
    move:
      move && isValidMove(move)
        ? {
            dice: [move.dice[0], move.dice[1]] as const,
            direction: move.direction,
            bonusRoll: move.bonusRoll,
          }
        : null,
    bill: publicBill(state.bill),
    players: state.players.map(({ id, status, cash, position, skipNextTurn }) => ({
      id,
      status,
      cash,
      position,
      skipNextTurn,
    })),
  }
  if (state.status === 'finished') {
    return {
      ...view,
      status: 'finished',
      turn: null,
      decision: null,
      result: { winnerId: state.result.winnerId },
      legalActions: [],
    }
  }
  const { turn, decision } = state
  const checked = viewer === null ? null : checkDecision(mode, state, viewer)
  return {
    ...view,
    status: 'playing',
    turn: { ownerId: turn.ownerId, consecutiveDoubles: turn.consecutiveDoubles },
    decision: publicDecision(decision),
    legalActions: checked?.ok ? checked.legalActions : [],
  }
}

function applyMovement(
  mode: Mode,
  state: GameState,
  player: Player,
  route: Route,
  events: GameEvent[]
): Player | null {
  const { board, lapIncome = 0 } = state.config
  const { moves, landing } = route
  const start = board.find((cell) => cell.type === 'start')
  if (!start) {
    return null
  }

  let cash = player.cash
  let skipNextTurn = player.skipNextTurn
  function grant(reason: CreditReason, amount: number): boolean {
    const balance = credit(cash, amount)
    if (balance === null) {
      return false
    }
    cash = balance
    if (amount > 0) {
      events.push({ type: 'cash-credited', playerId: player.id, reason, amount })
    }
    return true
  }

  for (const move of moves) {
    events.push({ type: 'moved', playerId: player.id, ...move })
    if (move.direction !== 'forward') {
      continue
    }
    for (const id of [...move.passed, move.to]) {
      if (id === start.id && !grant('lap-income', lapIncome)) {
        return null
      }
    }
  }

  if (landing?.type === 'start' && mode.cells?.start) {
    const outcome = mode.cells.start.onLand({
      actorId: player.id,
      cellId: landing.id,
      round: state.round,
      config: { ...landing.config },
    })
    const effect = outcome?.effect
    if (effect?.kind === 'credit') {
      if (!grant('start-landing-bonus', effect.amount)) {
        return null
      }
    } else if (effect?.kind === 'skip-next-turn') {
      if (!skipNextTurn) {
        skipNextTurn = true
        events.push({ type: 'turn-skip-scheduled', playerId: player.id })
      }
    } else if (effect?.kind !== 'finish') {
      return null
    }
  }
  return { ...player, cash, skipNextTurn, position: moves[moves.length - 1].to }
}

function resolveAction(
  mode: Mode,
  decision: Decision,
  input: Input,
  nowMs: number,
  legalActions: readonly Action[]
): Action['type'] | TimeoutOutcome | RuleError {
  const { deadlineMs } = decision
  if (input.kind === 'expire') {
    if (deadlineMs === null || input.deadlineMs !== deadlineMs) {
      return { code: 'stale-decision' }
    }
    if (nowMs < deadlineMs) {
      return { code: 'not-due' }
    }
    const outcome = mode.onTimeout?.(decision.type)
    if (outcome === 'eliminate' || (outcome === 'decline' && decision.type === 'purchase')) {
      return outcome
    }
    return { code: 'wrong-mode' }
  }

  if (deadlineMs !== null && nowMs >= deadlineMs) {
    return { code: 'expired' }
  }
  const { action } = input
  if (!action || Object.keys(action).length !== 1 || !Object.hasOwn(action, 'type')) {
    return { code: 'illegal-action' }
  }
  if (!legalActions.some((allowed) => allowed.type === action.type)) {
    const unaffordable =
      (decision.type === 'purchase' && action.type === 'buy') ||
      (decision.type === 'payment' && action.type === 'pay')
    return { code: unaffordable ? 'insufficient-funds' : 'illegal-action' }
  }
  return action.type
}

export function execute(mode: Mode, state: GameState, input: Input, nowMs: number): Result {
  if (!matchesMode(mode, state)) {
    return { ok: false, error: { code: 'wrong-mode' } }
  }
  if (state.status !== 'playing') {
    return { ok: false, error: { code: input?.kind === 'expire' ? 'stale-decision' : 'finished' } }
  }
  if (input?.kind !== 'player' && input?.kind !== 'expire') {
    return { ok: false, error: { code: 'illegal-action' } }
  }
  if (
    input.kind === 'expire' &&
    (Object.keys(input).length !== 3 || !Object.hasOwn(input, 'deadlineMs'))
  ) {
    return { ok: false, error: { code: 'illegal-action' } }
  }
  if (input.kind === 'player' && input.expectedRevision !== state.revision) {
    return { ok: false, error: { code: 'stale-revision' } }
  }
  if (!state.decision || input.decisionId !== state.decision.id) {
    return { ok: false, error: { code: 'stale-decision' } }
  }
  const actorId = input.kind === 'player' ? input.actorId : state.decision.actorId
  const checked = checkDecision(mode, state, actorId)
  if (!checked.ok) {
    return checked
  }
  if (!isValidTime(nowMs)) {
    return invalidConfig('nowMs')
  }
  const { seat, fromIndex, legalActions, settlement } = checked
  const action = resolveAction(mode, state.decision, input, nowMs, legalActions)
  if (typeof action !== 'string') {
    return { ok: false, error: action }
  }

  const next = { ...structuredClone(state), revision: state.revision + 1 }
  const events: GameEvent[] = []
  if (action === 'roll') {
    return roll(mode, next, seat, fromIndex, nowMs)
  }
  if (action === 'surrender' || action === 'eliminate') {
    const settled = settlement ? settleBill(next, seat, settlement, events) : next
    return eliminatePlayer(mode, settled, seat, nowMs, events)
  }
  if (action === 'pay' && settlement) {
    return finishMove(settleBill(next, seat, settlement, events), seat, nowMs, events)
  }
  if ((action === 'buy' || action === 'decline') && next.decision.type === 'purchase') {
    const resolved = resolvePurchase(next, seat, next.decision, action, events)
    if (resolved) {
      return finishMove(resolved, seat, nowMs, events)
    }
  }
  return { ok: false, error: { code: 'invalid-state' } }
}

function roll(
  mode: Mode,
  state: PlayingState,
  seat: number,
  fromIndex: number,
  nowMs: number
): Result {
  const player = state.players[seat]
  const actorId = player.id
  const { board } = state.config
  const { dice, randomState } = rollDice(state.randomState)
  const outcome = getRollOutcome(mode, state, seat, dice)
  if ('code' in outcome) {
    return { ok: false, error: outcome }
  }
  const events: GameEvent[] = [{ type: 'dice-rolled', playerId: actorId, dice }]
  const next = { ...state, randomState }
  if (outcome.kind === 'eliminate') {
    return eliminatePlayer(mode, next, seat, nowMs, events)
  }

  let route: Route | null
  if (outcome.kind === 'move' || outcome.kind === 'go-to-jail') {
    const target = board.find((cell) => cell.id === outcome.targetId)
    if (!target) {
      return { ok: false, error: { code: 'wrong-mode' } }
    }
    const resolveLanding = outcome.kind === 'move' && outcome.resolveLanding
    route = traceDirectMovement(board, player.position, target, resolveLanding)
  } else {
    route = traceMovement(board, fromIndex, dice[0] + dice[1], mode.rollDirection)
  }
  if (!route) {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  const moved = applyMovement(mode, state, player, route, events)
  if (!moved) {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  const players = next.players.with(seat, moved)
  if (outcome.kind === 'go-to-jail') {
    events.push({ type: 'sent-to-jail', playerId: actorId, cellId: moved.position })
  }
  const move: Move = {
    dice: [...dice],
    direction: route.moves[0].direction,
    bonusRoll: outcome.kind === 'bonus-roll',
  }
  const landed = { ...next, players, move }
  if (route.landing?.type === 'property') {
    const prompt = propertyLanding(mode, landed, route.landing)
    if ('code' in prompt) {
      return { ok: false, error: prompt }
    }
    if (prompt.type === 'purchase') {
      const { propertyId, price } = prompt
      events.push({ type: 'purchase-offered', playerId: actorId, propertyId, price })
      return openDecision(landed, prompt, nowMs, events)
    }
    if (prompt.type === 'payment') {
      const { bill } = prompt
      const settlement = getSettlement(landed, seat, bill)
      if (!settlement) {
        return { ok: false, error: { code: 'invalid-state' } }
      }
      if (settlement.paidAmount < bill.assessedAmount && mode.canSurrender?.('payment') !== true) {
        return { ok: false, error: { code: 'wrong-mode' } }
      }
      events.push({ type: 'bill-opened', bill: { ...bill } })
      return openDecision({ ...landed, bill }, { type: 'payment', billId: bill.id }, nowMs, events)
    }
  }
  return finishMove(landed, seat, nowMs, events)
}

function finishMove(state: PlayingState, seat: number, nowMs: number, events: GameEvent[]): Result {
  if (state.move?.bonusRoll && state.players[seat].status === 'active') {
    const turn = { ...state.turn, consecutiveDoubles: state.turn.consecutiveDoubles + 1 }
    return openRoll({ ...state, turn }, nowMs, events)
  }
  return nextTurn(state, seat, nowMs, events)
}
