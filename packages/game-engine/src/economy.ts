import type { Cell, CellId } from './board.js'
import type { DecisionData, GameEvent, Mode, PlayerId, PlayingState, RuleError } from './game.js'
import { randomInt } from './random.js'

type Property = { readonly ownerId: PlayerId | null }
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
  readonly reason: 'rent'
  readonly propertyId: CellId
  readonly debtorId: PlayerId
  readonly creditorId: PlayerId
  readonly assessedAmount: number
}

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
  | {
      readonly type: 'bill-paid'
      readonly billId: string
      readonly propertyId: CellId
      readonly debtorId: PlayerId
      readonly creditorId: PlayerId
      readonly assessedAmount: number
      readonly paidAmount: number
      readonly creditedAmount: number
    }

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

function debit(cash: number, amount: number): number | null {
  return isValidAmount(cash) && isValidAmount(amount) && cash >= amount ? cash - amount : null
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

export function propertyLanding(
  mode: Mode,
  state: PlayingState,
  cell: Extract<Cell, { type: 'property' }>
): Purchase | { type: 'payment'; bill: Bill } | { type: 'finish' } | RuleError {
  const { id: propertyId, price, rent } = cell
  const actorId = state.turn.ownerId
  const ownerId = state.properties[propertyId]?.ownerId
  if (
    !isValidAmount(price) ||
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
  creditorSeat: number
  paidAmount: number
  creditedAmount: number
  debtorCash: number
  creditorCash: number
}

// Use the original assessment even if the current tariff differs. Only an exit can pay less.
export function getSettlement(state: PlayingState, seat: number, bill: Bill): Settlement | null {
  const debtor = state.players[seat]
  const creditorSeat = state.players.findIndex((player) => player.id === bill.creditorId)
  const creditor = state.players[creditorSeat]
  if (
    bill.reason !== 'rent' ||
    bill.debtorId !== debtor.id ||
    bill.propertyId !== debtor.position ||
    state.properties[bill.propertyId]?.ownerId !== bill.creditorId ||
    creditor?.status !== 'active' ||
    creditorSeat === seat ||
    !isValidAmount(bill.assessedAmount) ||
    bill.assessedAmount === 0
  ) {
    return null
  }
  const paidAmount = Math.min(debtor.cash, bill.assessedAmount)
  const creditedAmount = paidAmount
  const debtorCash = debit(debtor.cash, paidAmount)
  const creditorCash = credit(creditor.cash, creditedAmount)
  if (debtorCash === null || creditorCash === null) {
    return null
  }
  return { bill, creditorSeat, paidAmount, creditedAmount, debtorCash, creditorCash }
}

export function settleBill(
  state: PlayingState,
  seat: number,
  settlement: Settlement,
  events: GameEvent[]
): PlayingState {
  const { bill, creditorSeat, paidAmount, creditedAmount, debtorCash, creditorCash } = settlement
  const players = [...state.players]
  players[seat] = { ...players[seat], cash: debtorCash }
  players[creditorSeat] = { ...players[creditorSeat], cash: creditorCash }
  events.push({
    type: 'bill-paid',
    billId: bill.id,
    propertyId: bill.propertyId,
    debtorId: bill.debtorId,
    creditorId: bill.creditorId,
    assessedAmount: bill.assessedAmount,
    paidAmount,
    creditedAmount,
  })
  return { ...state, players, bill: null }
}
