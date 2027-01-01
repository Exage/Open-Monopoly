import { isProperty, type Cell, type CellId } from './board.js'
import type { Mortgage } from './config.js'
import type {
  DecisionData,
  GameEvent,
  GameState,
  Mode,
  PlayerId,
  PlayingState,
  RuleError,
} from './game.js'
import { randomInt } from './random.js'

export type Property = {
  readonly ownerId: PlayerId | null
  readonly level?: number
  readonly mortgageExpiryRound?: number
}
export type Properties = Readonly<Record<CellId, Property>>

export type PropertyContext = {
  readonly propertyId: CellId
  readonly actorId: PlayerId
  readonly ownerId: PlayerId | null
  readonly price: number
  readonly rent: number
}

export type PropertyOutcome = 'finish' | 'purchase' | 'rent'

export type Bill = {
  readonly id: string
  readonly debtorId: PlayerId
  readonly assessedAmount: number
} & (
  | { readonly reason: 'rent'; readonly propertyId: CellId; readonly creditorId: PlayerId }
  | { readonly reason: 'cell'; readonly cellId: CellId; readonly creditorId: null }
)

type Purchase = Extract<DecisionData, { type: 'purchase' }>

type PurchaseEvent = {
  readonly playerId: PlayerId
  readonly propertyId: CellId
  readonly price: number
}

export type EconomyEvent =
  | ({ readonly type: 'purchase-offered' } & PurchaseEvent)
  | ({ readonly type: 'property-purchased' } & PurchaseEvent)
  | ({ readonly type: 'purchase-declined' } & PurchaseEvent)
  | { readonly type: 'property-released'; readonly propertyId: CellId; readonly playerId: PlayerId }
  | { readonly type: 'bill-opened'; readonly bill: Bill }
  | ({
      readonly type: 'bill-paid'
      readonly billId: string
      readonly debtorId: PlayerId
      readonly assessedAmount: number
      readonly paidAmount: number
    } & (
      | {
          readonly propertyId: CellId
          readonly creditorId: PlayerId
          readonly creditedAmount: number
        }
      | { readonly cellId: CellId; readonly creditorId: null; readonly creditedAmount: 0 }
    ))

export function isValidAmount(amount: number): boolean {
  return Number.isSafeInteger(amount) && amount >= 0
}

export function credit(cash: number, amount: number): number | null {
  if (!isValidAmount(cash) || !isValidAmount(amount)) {
    return null
  }
  const balance = cash + amount
  return isValidAmount(balance) ? balance : null
}

export function debit(cash: number, amount: number): number | null {
  return isValidAmount(cash) && isValidAmount(amount) && cash >= amount ? cash - amount : null
}

// Only the intermediate product may exceed the safe integer range. Snapshots contain numbers.
export function proceeds(price: number, percent: number): number {
  return Number((BigInt(price) * BigInt(percent)) / 100n)
}

export function redemptionCost(price: number, mortgage: Mortgage): number {
  return Number((BigInt(price) * BigInt(mortgage.redemptionPercent) + 99n) / 100n)
}

function assignProperty(
  properties: Record<CellId, Property>,
  propertyId: CellId,
  ownerId: PlayerId
): boolean {
  if (properties[propertyId]?.ownerId !== null) {
    return false
  }
  properties[propertyId] = { ownerId }
  return true
}

export function dealProperties(
  propertyIds: readonly CellId[],
  playerIds: readonly PlayerId[],
  countPerPlayer: number,
  randomState: number
): { properties: Properties; randomState: number } | null {
  const properties = Object.fromEntries(propertyIds.map((id) => [id, { ownerId: null }]))
  if (countPerPlayer === 0) {
    return { properties, randomState }
  }

  const shuffled = [...propertyIds]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const draw = randomInt(randomState, i + 1)
    randomState = draw.randomState
    const swap = shuffled[i]
    shuffled[i] = shuffled[draw.value]
    shuffled[draw.value] = swap
  }

  let index = 0
  for (let round = 0; round < countPerPlayer; round++) {
    for (const playerId of playerIds) {
      if (!assignProperty(properties, shuffled[index++], playerId)) {
        return null
      }
    }
  }
  return { properties, randomState }
}

export function propertyRent(
  mode: Mode,
  state: GameState,
  cell: Extract<Cell, { type: 'property' }>
): number | null {
  const { rent } = cell
  const title = state.properties[cell.id]
  if (title?.mortgageExpiryRound !== undefined) {
    return 0
  }
  if (typeof rent === 'number') {
    return rent
  }
  if (rent.kind === 'roll') {
    const dice = state.move?.dice
    return dice ? (dice[0] + dice[1]) * rent.multiplier : null
  }
  if (!title?.ownerId) {
    return rent.amounts[0]
  }
  let owned = 0
  let size = 0
  for (const member of state.config.board) {
    if (!isProperty(member) || member.groupId !== cell.groupId) {
      continue
    }
    size++
    const other = state.properties[member.id]
    if (
      other?.ownerId === title.ownerId &&
      (mode.countMortgagedForRent || other.mortgageExpiryRound === undefined)
    ) {
      owned++
    }
  }
  if (rent.kind === 'ownership-count') {
    return rent.amounts[owned - 1]
  }
  const level = title.level ?? 0
  return level === 0 && owned === size ? rent.fullSetRent : rent.amounts[level]
}

export function propertyLanding(
  mode: Mode,
  state: PlayingState,
  cell: Extract<Cell, { type: 'property' }>
): Purchase | { type: 'payment'; bill: Bill } | { type: 'finish' } | RuleError {
  const { id: propertyId, price } = cell
  const rent = propertyRent(mode, state, cell)
  const actorId = state.turn.ownerId
  const ownerId = state.properties[propertyId]?.ownerId
  if (
    !isValidAmount(price) ||
    rent === null ||
    !isValidAmount(rent) ||
    (ownerId !== null && !state.players.some((p) => p.id === ownerId && p.status === 'active'))
  ) {
    return { code: 'invalid-state' }
  }
  if (!mode.onProperty) {
    return { type: 'finish' }
  }
  const outcome = mode.onProperty({ actorId, ownerId, propertyId, price, rent })
  if (outcome === 'finish') {
    return { type: 'finish' }
  }
  if (outcome === 'purchase' && ownerId === null) {
    return { type: 'purchase', propertyId, price }
  }
  if (outcome === 'rent' && ownerId !== null && ownerId !== actorId && rent > 0) {
    const bill: Bill = {
      id: `bill-${state.decisionSequence + 1}`,
      reason: 'rent',
      propertyId,
      debtorId: actorId,
      creditorId: ownerId,
      assessedAmount: rent,
    }
    return { type: 'payment', bill }
  }
  return { code: 'wrong-mode' }
}

export function resolvePurchase(
  state: PlayingState,
  seat: number,
  offer: Purchase,
  action: 'buy' | 'decline',
  events: GameEvent[]
): PlayingState | null {
  const player = state.players[seat]
  const { propertyId, price } = offer
  if (action === 'decline') {
    events.push({ type: 'purchase-declined', playerId: player.id, propertyId, price })
    return state
  }
  const cash = debit(player.cash, price)
  const properties = { ...state.properties }
  if (cash === null || !assignProperty(properties, propertyId, player.id)) {
    return null
  }
  events.push({ type: 'property-purchased', playerId: player.id, propertyId, price })
  return {
    ...state,
    players: state.players.with(seat, { ...player, cash }),
    properties,
  }
}

export type Settlement = {
  bill: Bill
  creditor: { seat: number; cash: number } | null
  paidAmount: number
  debtorCash: number
}

// Use the original assessment even if the current tariff differs. Only an exit can pay less.
export function getSettlement(
  state: PlayingState,
  seat: number,
  bill: Bill,
  availableCash = state.players[seat].cash
): Settlement | null {
  const debtor = state.players[seat]
  if (
    bill.debtorId !== debtor.id ||
    !isValidAmount(bill.assessedAmount) ||
    bill.assessedAmount === 0
  ) {
    return null
  }
  const paidAmount = Math.min(availableCash, bill.assessedAmount)
  const debtorCash = debit(availableCash, paidAmount)
  if (debtorCash === null) {
    return null
  }
  if (bill.reason === 'cell') {
    const origin = state.config.board.find((cell) => cell.id === bill.cellId)
    if (
      bill.creditorId !== null ||
      bill.cellId !== debtor.position ||
      'propertyId' in bill ||
      !origin ||
      origin.type === 'property' ||
      origin.type === 'transfer' ||
      origin.type === 'empty'
    ) {
      return null
    }
    return { bill, paidAmount, debtorCash, creditor: null }
  }
  const creditorSeat = state.players.findIndex((player) => player.id === bill.creditorId)
  const creditor = state.players[creditorSeat]
  if (
    bill.reason !== 'rent' ||
    'cellId' in bill ||
    bill.propertyId !== debtor.position ||
    state.properties[bill.propertyId]?.ownerId !== bill.creditorId ||
    creditor?.status !== 'active' ||
    creditorSeat === seat
  ) {
    return null
  }
  const cash = credit(creditor.cash, paidAmount)
  if (cash === null) {
    return null
  }
  return { bill, paidAmount, debtorCash, creditor: { seat: creditorSeat, cash } }
}

export function settleBill(
  state: PlayingState,
  seat: number,
  settlement: Settlement,
  events: GameEvent[]
): PlayingState {
  const { bill, creditor, paidAmount, debtorCash } = settlement
  const players = [...state.players]
  players[seat] = { ...players[seat], cash: debtorCash }
  if (creditor) {
    players[creditor.seat] = { ...players[creditor.seat], cash: creditor.cash }
  }
  events.push({
    type: 'bill-paid',
    billId: bill.id,
    debtorId: bill.debtorId,
    assessedAmount: bill.assessedAmount,
    paidAmount,
    ...(bill.reason === 'cell'
      ? { cellId: bill.cellId, creditorId: null, creditedAmount: 0 as const }
      : { propertyId: bill.propertyId, creditorId: bill.creditorId, creditedAmount: paidAmount }),
  })
  return { ...state, players, bill: null }
}
