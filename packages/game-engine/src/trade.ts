import { isProperty, type CellId } from './board.js'
import { credit, debit, isValidAmount, type Property } from './economy.js'
import type { Mode, OwnerDecision, PlayerId, PlayingState, Result, RuleError } from './game.js'
import { collectUniqueIds } from './ids.js'
import { getLiquidation } from './properties.js'
import { openDecision } from './turns.js'

export type TradeSide = {
  readonly cash: number
  readonly propertyIds: readonly CellId[]
}

export type TradeTerms = {
  readonly give: TradeSide
  readonly receive: TradeSide
}

export type TradeOffer = TradeTerms & {
  readonly type: 'offer-trade'
  readonly recipientId: PlayerId
}

export type TradeOption = {
  readonly type: 'offer-trade'
  readonly recipientId: PlayerId
  readonly givePropertyIds: readonly CellId[]
  readonly receivePropertyIds: readonly CellId[]
  readonly maxGiveCash: number
  readonly maxReceiveCash: number
}

type TradeParties = {
  readonly proposerId: PlayerId
  readonly recipientId: PlayerId
}

export type PendingTrade = TradeTerms & TradeParties & { readonly resume: OwnerDecision }

export type TradeEvent = TradeParties &
  (
    | { readonly type: 'trade-offered' }
    | { readonly type: 'trade-accepted' }
    | { readonly type: 'trade-rejected' }
  )

function copySide({ cash, propertyIds }: TradeSide): TradeSide {
  return { cash, propertyIds: [...propertyIds] }
}

export function copyTerms({ give, receive }: TradeTerms): TradeTerms {
  return { give: copySide(give), receive: copySide(receive) }
}

export function tradeOptions(state: PlayingState, ownerSeat: number): TradeOption[] {
  const { config, players, turn, properties, bill, decision } = state
  const limit = config.tradeLimit ?? 0
  const made = turn.offersMade ?? 0
  if (!limit || (decision.type !== 'trade' && made >= limit)) {
    return []
  }
  const owner = players[ownerSeat]
  const developed = new Set(
    config.board.flatMap((cell) =>
      isProperty(cell) && properties[cell.id].level ? [cell.groupId] : []
    )
  )
  const available = new Map<PlayerId, CellId[]>()
  for (const cell of config.board) {
    if (
      !isProperty(cell) ||
      developed.has(cell.groupId) ||
      (bill?.reason === 'rent' && cell.id === bill.propertyId)
    ) {
      continue
    }
    const { ownerId, mortgageExpiryRound } = properties[cell.id]
    if (ownerId !== null && mortgageExpiryRound === undefined) {
      const titles = available.get(ownerId) ?? []
      titles.push(cell.id)
      available.set(ownerId, titles)
    }
  }
  const options: TradeOption[] = []
  const givePropertyIds = available.get(owner.id) ?? []
  for (const recipient of players) {
    if (recipient.id === owner.id || recipient.status !== 'active') {
      continue
    }
    const receivePropertyIds = available.get(recipient.id) ?? []
    if (
      (!givePropertyIds.length && !receivePropertyIds.length) ||
      (!givePropertyIds.length && !owner.cash) ||
      (!receivePropertyIds.length && !recipient.cash)
    ) {
      continue
    }
    options.push({
      type: 'offer-trade',
      recipientId: recipient.id,
      givePropertyIds,
      receivePropertyIds,
      maxGiveCash: owner.cash,
      maxReceiveCash: recipient.cash,
    })
  }
  return options
}

function validSide(side: TradeSide): boolean {
  return (
    side !== null &&
    typeof side === 'object' &&
    Object.keys(side).length === 2 &&
    Object.hasOwn(side, 'propertyIds') &&
    Object.hasOwn(side, 'cash') &&
    isValidAmount(side.cash) &&
    !!collectUniqueIds(side.propertyIds) &&
    (side.cash > 0 || side.propertyIds.length > 0)
  )
}

export function pendingTrade(state: PlayingState): PendingTrade | null {
  const { decision, trade, turn } = state
  if (
    !trade ||
    decision.type !== 'trade' ||
    trade.proposerId !== turn.ownerId ||
    trade.recipientId !== decision.actorId ||
    trade.proposerId === trade.recipientId ||
    !validSide(trade.give) ||
    !validSide(trade.receive)
  ) {
    return null
  }
  return trade
}

export type Exchange = Pick<PlayingState, 'players' | 'properties'>

// Quote the entire exchange against the current holdings, both when offering and when answering.
export function checkExchange(
  mode: Mode,
  state: PlayingState,
  ownerSeat: number,
  option: TradeOption,
  { give, receive }: TradeTerms
): Exchange | RuleError {
  if (
    !validSide(give) ||
    !validSide(receive) ||
    give.propertyIds.length + receive.propertyIds.length === 0
  ) {
    return { code: 'illegal-action' }
  }
  if (
    !give.propertyIds.every((id) => option.givePropertyIds.includes(id)) ||
    !receive.propertyIds.every((id) => option.receivePropertyIds.includes(id))
  ) {
    return { code: 'invalid-target' }
  }
  const recipientSeat = state.players.findIndex((player) => player.id === option.recipientId)
  const owner = state.players[ownerSeat]
  const recipient = state.players[recipientSeat]
  const ownerDebit = debit(owner.cash, give.cash)
  const recipientDebit = debit(recipient.cash, receive.cash)
  if (ownerDebit === null || recipientDebit === null) {
    return { code: 'insufficient-funds' }
  }
  const ownerCash = credit(ownerDebit, receive.cash)
  const recipientCash = credit(recipientDebit, give.cash)
  if (ownerCash === null || recipientCash === null) {
    return { code: 'illegal-action' }
  }
  const players = [...state.players]
  players[ownerSeat] = { ...owner, cash: ownerCash }
  players[recipientSeat] = { ...recipient, cash: recipientCash }
  const properties: Record<CellId, Property> = { ...state.properties }
  for (const id of give.propertyIds) {
    properties[id] = { ownerId: recipient.id }
  }
  for (const id of receive.propertyIds) {
    properties[id] = { ownerId: owner.id }
  }

  // An exchange must leave the interrupted bill payable, including on an immediate exit.
  const projected = { ...state, players, properties }
  if (
    (state.bill &&
      ownerCash < state.bill.assessedAmount &&
      mode.canSurrender?.('payment') !== true) ||
    !getLiquidation(projected, ownerSeat, state.bill) ||
    !getLiquidation(projected, recipientSeat, null)
  ) {
    return { code: 'illegal-action' }
  }
  return { players, properties }
}

export function proposeTrade(state: PlayingState, offer: TradeOffer, nowMs: number): Result {
  const { decision, turn } = state
  let resume: OwnerDecision
  switch (decision.type) {
    case 'roll':
      resume = { type: 'roll' }
      break
    case 'purchase':
      resume = { type: 'purchase', propertyId: decision.propertyId, price: decision.price }
      break
    case 'payment':
      resume = { type: 'payment', billId: decision.billId }
      break
    default:
      return { ok: false, error: { code: 'illegal-action' } }
  }
  const parties = { proposerId: turn.ownerId, recipientId: offer.recipientId }
  const trade = { ...parties, ...copyTerms(offer), resume }
  return openDecision(
    { ...state, trade, turn: { ...turn, offersMade: (turn.offersMade ?? 0) + 1 } },
    { type: 'trade' },
    nowMs,
    [{ type: 'trade-offered', ...parties }],
    offer.recipientId
  )
}

export function respondToTrade(
  state: PlayingState,
  action: 'accept' | 'reject',
  nowMs: number
): Result {
  const { trade, ...rest } = state
  if (!trade) {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  const type = action === 'accept' ? 'trade-accepted' : 'trade-rejected'
  return openDecision(rest, trade.resume, nowMs, [
    { type, proposerId: state.turn.ownerId, recipientId: state.decision.actorId },
  ])
}
