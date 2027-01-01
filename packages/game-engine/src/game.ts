import {
  isValidBid,
  publicBid,
  respondToBid,
  startAuction,
  type AuctionEvent,
  type BidDecision,
} from './auction.js'
import { copyCell, isProperty } from './board.js'
import type { Board, CellId, GroupId, Movement, RollDirection } from './board.js'
import {
  cellRule,
  isValidCellRules,
  isValidCellStates,
  isValidChoice,
  type CellChoice,
  type CellRules,
  type JsonValue,
} from './cells.js'
import {
  isValidTimers,
  resolveConfig,
  type GameConfig,
  type Preset,
  type RoomSettings,
} from './config.js'
import {
  dealProperties,
  getSettlement,
  isValidAmount,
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
import { choose, roll, type LandingEvent } from './landing.js'
import {
  applyPropertyAction,
  propertyOptions,
  publicProperties,
  type PropertyAction,
  type PropertyEvent,
  type PropertyOption,
  type PropertyView,
} from './properties.js'
import { isValidRandomState } from './random.js'
import {
  checkExchange,
  copyTerms,
  pendingTrade,
  proposeTrade,
  respondToTrade,
  tradeOptions,
  type Exchange,
  type PendingTrade,
  type TradeEvent,
  type TradeOffer,
  type TradeOption,
  type TradeTerms,
} from './trade.js'
import { decisionId, eliminatePlayer, finishMove, openRoll } from './turns.js'
import type { DoubleContext, DoubleOutcome } from './turns.js'

export type PlayerId = string
export type TimeoutOutcome = 'eliminate' | 'decline' | 'withdraw' | 'reject' | 'choose-default'

export type Mode = {
  readonly id: string
  readonly version: number
  readonly rollDirection?: RollDirection
  readonly onDouble?: (context: DoubleContext) => DoubleOutcome
  readonly onProperty?: (context: PropertyContext) => PropertyOutcome
  readonly countMortgagedForRent?: boolean
  readonly canManageProperty?: (
    action: PropertyAction['type'],
    decision: Decision['type']
  ) => boolean
  readonly onTimeout?: (decision: Decision['type']) => TimeoutOutcome
  readonly canSurrender?: (decision: Decision['type']) => boolean
  readonly getWinner?: (activePlayerIds: readonly PlayerId[]) => PlayerId | null
  readonly cells?: CellRules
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
  readonly builtGroupIds?: readonly GroupId[]
  readonly offersMade?: number
}

export type Move = {
  readonly dice: readonly [number, number]
  readonly direction: Movement['direction']
  readonly bonusRoll: boolean
}

export type OwnerDecision =
  | { readonly type: 'roll' }
  | { readonly type: 'purchase'; readonly propertyId: CellId; readonly price: number }
  | { readonly type: 'payment'; readonly billId: string }

export type DecisionData = OwnerDecision | BidDecision | CellChoice | { readonly type: 'trade' }

export type Decision = DecisionData & {
  readonly id: string
  readonly actorId: PlayerId
  readonly deadlineMs: number | null
}

type VisibleDecision =
  Exclude<Decision, CellChoice> | Omit<Extract<Decision, CellChoice>, 'options' | 'defaultId'>

type MatchPhase<D> =
  | { readonly status: 'playing'; readonly turn: Turn; readonly decision: D }
  | {
      readonly status: 'finished'
      readonly turn: null
      readonly decision: null
      readonly result: { readonly winnerId: PlayerId }
    }

type MatchData<D> = MatchPhase<D> & {
  readonly matchId: string
  readonly revision: number
  readonly players: readonly Player[]
  readonly move: Move | null
  readonly bill: Bill | null
  readonly round: number
}

export type GameState = MatchData<Decision> & {
  readonly cellStates?: Readonly<Record<CellId, JsonValue>>
  readonly trade?: PendingTrade
  readonly properties: Properties
  readonly modeId: Mode['id']
  readonly modeVersion: Mode['version']
  readonly config: GameConfig
  readonly decisionSequence: number
  readonly randomState: number
}

export type PlayingState = Extract<GameState, { status: 'playing' }>

type Choose = { readonly type: 'choose'; readonly optionId: string }

export type Action =
  | Choose
  | PropertyAction
  | TradeOffer
  | { readonly type: 'raise' }
  | { readonly type: 'withdraw' }
  | { readonly type: 'accept' }
  | { readonly type: 'reject' }
  | { readonly type: 'roll' }
  | { readonly type: 'buy' }
  | { readonly type: 'decline' }
  | { readonly type: 'pay' }
  | { readonly type: 'surrender' }

export type LegalAction = Exclude<Action, TradeOffer> | TradeOption

export type PlayerView = MatchData<VisibleDecision> & {
  readonly trade?: TradeTerms
  readonly board: Board
  readonly properties: Readonly<Record<CellId, PropertyView>>
  readonly legalActions: readonly LegalAction[]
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

export type GameEvent =
  | LandingEvent
  | AuctionEvent
  | TradeEvent
  | EconomyEvent
  | PropertyEvent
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
  | { readonly code: 'invalid-target' }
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
  return (
    isValidId(mode?.id) &&
    Number.isSafeInteger(mode.version) &&
    mode.version >= 0 &&
    (mode.onDouble === undefined || typeof mode.onDouble === 'function') &&
    (mode.onProperty === undefined || typeof mode.onProperty === 'function') &&
    (mode.countMortgagedForRent === undefined || typeof mode.countMortgagedForRent === 'boolean') &&
    (mode.canManageProperty === undefined || typeof mode.canManageProperty === 'function') &&
    (mode.onTimeout === undefined || typeof mode.onTimeout === 'function') &&
    (mode.canSurrender === undefined || typeof mode.canSurrender === 'function') &&
    (mode.getWinner === undefined || typeof mode.getWinner === 'function') &&
    isValidCellRules(mode.cells) &&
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
  const resolved = resolveConfig(preset, overrides, playerIds.length, mode.cells)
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
  legalActions: LegalAction[]
  options: PropertyOption[]
  settlement: Settlement | null
  exchange?: Exchange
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
  const { decision, bill, move, turn, players } = state
  const seat = players.findIndex((player) => player.id === actorId)
  const ownerSeat = players.findIndex((player) => player.id === turn.ownerId)
  const owner = players[ownerSeat]
  const responding = decision?.type === 'bid' || decision?.type === 'trade'
  if (
    actorId !== decision?.actorId ||
    players[seat]?.status !== 'active' ||
    (!responding && seat !== ownerSeat)
  ) {
    return { ok: false, error: { code: 'wrong-actor' } }
  }

  // Positions, dice and bills belong to the turn owner even when another seat must respond.
  const trade = pendingTrade(state)
  const choice = decision.type === 'trade' ? trade?.resume : decision
  const { offersMade = 0 } = turn
  const { tradeLimit = 0, auctionStep } = state.config
  if (
    !choice ||
    owner?.status !== 'active' ||
    !isValidAmount(tradeLimit) ||
    !isValidAmount(offersMade) ||
    offersMade > tradeLimit ||
    (auctionStep != null && (!isValidAmount(auctionStep) || auctionStep === 0)) ||
    (decision.type === 'trade') !== (state.trade !== undefined) ||
    (trade && offersMade === 0)
  ) {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  const fromIndex = state.config.board.findIndex((cell) => cell.id === owner.position)
  const { builtGroupIds } = state.turn
  const { lapIncome = 0 } = state.config
  if (
    fromIndex === -1 ||
    !isValidAmount(lapIncome) ||
    !Number.isSafeInteger(state.round) ||
    state.round < 1 ||
    !Number.isSafeInteger(state.turn.consecutiveDoubles) ||
    state.turn.consecutiveDoubles < 0 ||
    (builtGroupIds !== undefined &&
      (!collectUniqueIds(builtGroupIds) ||
        builtGroupIds.some((id) => !state.config.groups?.includes(id)))) ||
    !Number.isSafeInteger(state.decisionSequence) ||
    state.decisionSequence < 1 ||
    decision.id !== decisionId(state.decisionSequence) ||
    !isValidDeadline(state) ||
    (choice.type === 'roll') !== (move === null) ||
    (choice.type === 'payment') !== (bill !== null) ||
    (move !== null && !isValidMove(move)) ||
    state.players.some(
      (player) =>
        (player.status !== 'active' && player.status !== 'eliminated') ||
        !isValidAmount(player.cash) ||
        typeof player.skipNextTurn !== 'boolean'
    ) ||
    !isValidCellStates(state, mode.cells) ||
    !isValidRandomState(state.randomState) ||
    !Number.isSafeInteger(state.revision + 1)
  ) {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  const options = propertyOptions(mode, state, ownerSeat)
  if (!options) {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  if (decision.type === 'bid') {
    if (!isValidBid(state)) {
      return { ok: false, error: { code: 'invalid-state' } }
    }
    return {
      ok: true,
      seat,
      fromIndex,
      options: [],
      settlement: null,
      legalActions: [{ type: 'raise' }, { type: 'withdraw' }],
    }
  }
  const legalActions: LegalAction[] = []
  let settlement = null
  const cell = state.config.board[fromIndex]
  if (decision.type === 'cell-choice') {
    if (cell.id !== decision.cellId || !isValidChoice(decision, cellRule(mode.cells, cell.type))) {
      return { ok: false, error: { code: 'invalid-state' } }
    }
    return {
      ok: true,
      seat,
      fromIndex,
      options: [],
      settlement: null,
      legalActions: decision.options.map((optionId) => ({ type: 'choose', optionId })),
    }
  }
  switch (choice.type) {
    case 'roll':
      legalActions.push({ type: 'roll' })
      break
    case 'purchase':
      if (
        !isProperty(cell) ||
        cell.id !== choice.propertyId ||
        state.properties[cell.id]?.ownerId !== null ||
        !isValidAmount(choice.price) ||
        choice.price !== cell.price
      ) {
        return { ok: false, error: { code: 'invalid-state' } }
      }
      if (owner.cash >= choice.price) {
        legalActions.push({ type: 'buy' })
      }
      legalActions.push({ type: 'decline' })
      break
    case 'payment':
      if (
        !bill ||
        !isValidId(bill.id) ||
        choice.billId !== bill.id ||
        (bill.reason === 'rent' ? !isProperty(cell) : !cellRule(mode.cells, cell.type))
      ) {
        return { ok: false, error: { code: 'invalid-state' } }
      }
      settlement = getSettlement(state, ownerSeat, bill)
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
  const offers = tradeOptions(state, ownerSeat)
  if (trade) {
    const option = offers.find((option) => option.recipientId === actorId)
    if (!option) {
      return { ok: false, error: { code: 'invalid-state' } }
    }
    const exchange = checkExchange(mode, state, ownerSeat, option, trade)
    if ('code' in exchange) {
      return { ok: false, error: { code: 'invalid-state' } }
    }
    return {
      ok: true,
      seat,
      fromIndex,
      options: [],
      settlement: null,
      exchange,
      legalActions: [{ type: 'accept' }, { type: 'reject' }],
    }
  }
  if (mode.canSurrender?.(decision.type) === true) {
    legalActions.push({ type: 'surrender' })
  }
  for (const option of options) {
    if (option.balance !== null) {
      legalActions.push(option.action)
    }
  }
  legalActions.push(...offers)
  return { ok: true, seat, fromIndex, legalActions, settlement, options }
}

function publicDecision(decision: Decision): VisibleDecision {
  const { id, actorId, deadlineMs, type } = decision
  switch (type) {
    case 'cell-choice':
      return { id, actorId, deadlineMs, type, cellId: decision.cellId }
    case 'bid':
      return { id, actorId, deadlineMs, ...publicBid(decision) }
    case 'trade':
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
  const { id, reason, debtorId, creditorId, assessedAmount } = bill
  return reason === 'cell'
    ? { id, reason, cellId: bill.cellId, debtorId, creditorId, assessedAmount }
    : { id, reason, propertyId: bill.propertyId, debtorId, creditorId, assessedAmount }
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
    properties: publicProperties(mode, state),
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
  const trade = pendingTrade(state)
  return {
    ...view,
    status: 'playing',
    turn: {
      ownerId: turn.ownerId,
      consecutiveDoubles: turn.consecutiveDoubles,
      ...(turn.offersMade !== undefined && { offersMade: turn.offersMade }),
      ...(turn.builtGroupIds &&
        collectUniqueIds(turn.builtGroupIds) && { builtGroupIds: [...turn.builtGroupIds] }),
    },
    decision: publicDecision(decision),
    ...(trade &&
      viewer !== null &&
      (viewer === trade.proposerId || viewer === trade.recipientId) && {
        trade: copyTerms(trade),
      }),
    legalActions: checked?.ok ? checked.legalActions : [],
  }
}

function resolveAction(
  mode: Mode,
  state: PlayingState,
  input: Input,
  nowMs: number,
  checked: CheckedDecision
):
  | Exclude<Action, PropertyAction | TradeOffer | Choose>['type']
  | 'eliminate'
  | Choose
  | PropertyOption
  | TradeOffer
  | RuleError {
  const { decision } = state
  const { deadlineMs } = decision
  if (input.kind === 'expire') {
    if (deadlineMs === null || input.deadlineMs !== deadlineMs) {
      return { code: 'stale-decision' }
    }
    if (nowMs < deadlineMs) {
      return { code: 'not-due' }
    }
    const outcome = mode.onTimeout?.(decision.type)
    if (outcome === 'choose-default' && decision.type === 'cell-choice') {
      return { type: 'choose', optionId: decision.defaultId }
    }
    if (
      (outcome === 'eliminate' &&
        (decision.type === 'roll' ||
          decision.type === 'purchase' ||
          decision.type === 'payment')) ||
      (outcome === 'decline' && decision.type === 'purchase') ||
      (outcome === 'withdraw' && decision.type === 'bid') ||
      (outcome === 'reject' && decision.type === 'trade')
    ) {
      return outcome
    }
    return { code: 'wrong-mode' }
  }

  if (deadlineMs !== null && nowMs >= deadlineMs) {
    return { code: 'expired' }
  }
  const { action } = input
  if (!action || !Object.hasOwn(action, 'type')) {
    return { code: 'illegal-action' }
  }
  if (action.type === 'choose' || decision.type === 'cell-choice') {
    if (
      decision.type !== 'cell-choice' ||
      action.type !== 'choose' ||
      Object.keys(action).length !== 2 ||
      !Object.hasOwn(action, 'optionId')
    ) {
      return { code: 'illegal-action' }
    }
    return decision.options.includes(action.optionId) ? action : { code: 'invalid-target' }
  }
  if (action.type === 'offer-trade') {
    if (
      Object.keys(action).length !== 4 ||
      !Object.hasOwn(action, 'recipientId') ||
      !Object.hasOwn(action, 'give') ||
      !Object.hasOwn(action, 'receive') ||
      decision.type === 'bid' ||
      decision.type === 'trade' ||
      (state.turn.offersMade ?? 0) >= (state.config.tradeLimit ?? 0)
    ) {
      return { code: 'illegal-action' }
    }
    const option = checked.legalActions.find(
      (item): item is TradeOption =>
        item.type === 'offer-trade' && item.recipientId === action.recipientId
    )
    if (!option) {
      return { code: 'invalid-target' }
    }
    const exchange = checkExchange(mode, state, checked.seat, option, action)
    return 'code' in exchange ? exchange : action
  }
  if (
    action.type === 'build' ||
    action.type === 'sell-level' ||
    action.type === 'mortgage' ||
    action.type === 'redeem'
  ) {
    if (
      Object.keys(action).length !== 2 ||
      !Object.hasOwn(action, 'propertyId') ||
      mode.canManageProperty?.(action.type, decision.type) !== true
    ) {
      return { code: 'illegal-action' }
    }
    return (
      checked.options.find(
        (option) =>
          option.action.type === action.type && option.action.propertyId === action.propertyId
      ) ?? { code: 'invalid-target' }
    )
  }
  if (Object.keys(action).length !== 1) {
    return { code: 'illegal-action' }
  }
  if (!checked.legalActions.some((allowed) => allowed.type === action.type)) {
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
  const { seat, fromIndex, settlement } = checked
  const action = resolveAction(mode, state, input, nowMs, checked)
  if (typeof action !== 'string' && 'code' in action) {
    return { ok: false, error: action }
  }

  const candidate = action === 'accept' ? { ...state, ...checked.exchange } : state
  const next = { ...structuredClone(candidate), revision: state.revision + 1 }
  const events: GameEvent[] = []
  if (typeof action !== 'string') {
    if (!('type' in action)) {
      return applyPropertyAction(next, seat, action)
    }
    return action.type === 'choose'
      ? choose(mode, next, seat, fromIndex, action.optionId, nowMs)
      : proposeTrade(next, action, nowMs)
  }
  if (action === 'accept' || action === 'reject') {
    return respondToTrade(next, action, nowMs)
  }
  if (action === 'raise' || action === 'withdraw') {
    return respondToBid(next, seat, action, nowMs, events)
  }
  if (action === 'roll') {
    return roll(mode, next, seat, fromIndex, nowMs)
  }
  if (action === 'surrender' || action === 'eliminate') {
    return eliminatePlayer(mode, next, seat, nowMs, events)
  }
  if (action === 'pay' && settlement) {
    return finishMove(settleBill(next, seat, settlement, events), seat, nowMs, events)
  }
  if ((action === 'buy' || action === 'decline') && next.decision.type === 'purchase') {
    const resolved = resolvePurchase(next, seat, next.decision, action, events)
    if (resolved) {
      if (action === 'decline' && resolved.config.auctionStep) {
        return startAuction(resolved, seat, nowMs, events)
      }
      return finishMove(resolved, seat, nowMs, events)
    }
  }
  return { ok: false, error: { code: 'invalid-state' } }
}
