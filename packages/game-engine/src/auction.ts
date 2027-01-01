import { isProperty, type CellId } from './board.js'
import { isValidAmount, resolvePurchase } from './economy.js'
import type { GameEvent, PlayerId, PlayingState, Result } from './game.js'
import { collectUniqueIds } from './ids.js'
import { finishMove, openDecision } from './turns.js'

export type BidDecision = {
  readonly type: 'bid'
  readonly propertyId: CellId
  readonly price: number
  readonly highBidderId: PlayerId | null
  readonly withdrawnIds: readonly PlayerId[]
}

export type AuctionEvent =
  | { readonly type: 'auction-started'; readonly propertyId: CellId; readonly price: number }
  | {
      readonly type: 'bid-raised'
      readonly propertyId: CellId
      readonly playerId: PlayerId
      readonly price: number
    }
  | { readonly type: 'bid-withdrawn'; readonly propertyId: CellId; readonly playerId: PlayerId }
  | { readonly type: 'auction-unsold'; readonly propertyId: CellId }

export function publicBid(decision: BidDecision): BidDecision {
  const { propertyId, price, highBidderId, withdrawnIds } = decision
  return {
    type: 'bid',
    propertyId,
    price,
    highBidderId,
    withdrawnIds: Array.isArray(withdrawnIds) ? [...withdrawnIds] : [],
  }
}

// Withdrawals only remove seats, so the last raise (or initial decline) is a stable cursor.
function nextBidder(state: PlayingState, bid: BidDecision): PlayerId | null {
  const { players, turn } = state
  const start = players.findIndex((player) => player.id === (bid.highBidderId ?? turn.ownerId))
  for (let offset = 1; offset < players.length; offset++) {
    const player = players[(start + offset) % players.length]
    if (
      player.id !== turn.ownerId &&
      player.status === 'active' &&
      player.cash >= bid.price &&
      !bid.withdrawnIds.includes(player.id)
    ) {
      return player.id
    }
  }
  return null
}

export function isValidBid(state: PlayingState): boolean {
  const { decision, config, players, turn } = state
  const step = config.auctionStep
  if (decision.type !== 'bid' || !step || !isValidAmount(step) || !state.move || state.bill) {
    return false
  }
  const { propertyId, price, highBidderId, withdrawnIds } = decision
  const owner = players.find((player) => player.id === turn.ownerId)
  const cell = config.board.find((cell) => cell.id === propertyId)
  const withdrawn = collectUniqueIds(withdrawnIds)
  if (
    owner?.status !== 'active' ||
    owner.position !== propertyId ||
    !isProperty(cell) ||
    state.properties[propertyId]?.ownerId !== null ||
    !isValidAmount(cell.price) ||
    !isValidAmount(price) ||
    price < cell.price ||
    (price - cell.price) % step !== 0 ||
    (price === cell.price) !== (highBidderId === null) ||
    !withdrawn
  ) {
    return false
  }
  for (const id of withdrawn) {
    const player = players.find((player) => player.id === id)
    if (id === owner.id || player?.status !== 'active' || player.cash < cell.price) {
      return false
    }
  }
  if (highBidderId !== null) {
    const leader = players.find((player) => player.id === highBidderId)
    if (
      leader?.status !== 'active' ||
      leader.id === owner.id ||
      withdrawn.has(leader.id) ||
      leader.cash < price - step
    ) {
      return false
    }
  }
  return nextBidder(state, decision) === decision.actorId
}

function advanceAuction(
  state: PlayingState,
  ownerSeat: number,
  high: { playerId: PlayerId; price: number } | null,
  withdrawnIds: readonly PlayerId[],
  nowMs: number,
  events: GameEvent[]
): Result {
  const { decision, config } = state
  if (
    (decision.type !== 'purchase' && decision.type !== 'bid') ||
    !config.auctionStep ||
    !isValidAmount(config.auctionStep)
  ) {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  const { propertyId } = decision
  const price = high ? high.price + config.auctionStep : decision.price
  const bid: BidDecision = {
    type: 'bid',
    propertyId,
    price,
    highBidderId: high?.playerId ?? null,
    withdrawnIds,
  }
  const bidder = isValidAmount(price) ? nextBidder(state, bid) : null
  if (bidder !== null) {
    return openDecision(state, bid, nowMs, events, bidder)
  }
  if (!high) {
    events.push({ type: 'auction-unsold', propertyId })
    return finishMove(state, ownerSeat, nowMs, events)
  }
  const winner = state.players.findIndex((player) => player.id === high.playerId)
  const sale = resolvePurchase(
    state,
    winner,
    { type: 'purchase', propertyId, price: high.price },
    'buy',
    events
  )
  return sale
    ? finishMove(sale, ownerSeat, nowMs, events)
    : { ok: false, error: { code: 'invalid-state' } }
}

export function startAuction(
  state: PlayingState,
  ownerSeat: number,
  nowMs: number,
  events: GameEvent[]
): Result {
  const { decision } = state
  if (decision.type !== 'purchase') {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  events.push({ type: 'auction-started', propertyId: decision.propertyId, price: decision.price })
  return advanceAuction(state, ownerSeat, null, [], nowMs, events)
}

export function respondToBid(
  state: PlayingState,
  seat: number,
  action: 'raise' | 'withdraw',
  nowMs: number,
  events: GameEvent[]
): Result {
  const { decision, config } = state
  if (decision.type !== 'bid' || !config.auctionStep) {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  const { propertyId, price, highBidderId, withdrawnIds } = decision
  const playerId = state.players[seat].id
  const ownerSeat = state.players.findIndex((player) => player.id === state.turn.ownerId)
  if (action === 'raise') {
    events.push({ type: 'bid-raised', propertyId, playerId, price })
    return advanceAuction(state, ownerSeat, { playerId, price }, withdrawnIds, nowMs, events)
  }
  events.push({ type: 'bid-withdrawn', propertyId, playerId })
  const high =
    highBidderId === null ? null : { playerId: highBidderId, price: price - config.auctionStep }
  return advanceAuction(state, ownerSeat, high, [...withdrawnIds, playerId], nowMs, events)
}
