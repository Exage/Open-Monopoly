import { isProperty, type Cell, type CellId, type GroupId } from './board.js'
import { propertySettingsError, type GameConfig } from './config.js'
import {
  credit,
  debit,
  isValidAmount,
  propertyRent,
  proceeds,
  redemptionCost,
  getSettlement,
  type Bill,
  type Properties,
  type Property,
} from './economy.js'
import type { GameEvent, GameState, Mode, PlayerId, PlayingState, Result } from './game.js'

type PropertyCell = Extract<Cell, { type: 'property' }>

export type PropertyAction =
  | { readonly type: 'build'; readonly propertyId: CellId }
  | { readonly type: 'sell-level'; readonly propertyId: CellId }
  | { readonly type: 'mortgage'; readonly propertyId: CellId }
  | { readonly type: 'redeem'; readonly propertyId: CellId }

type PropertyPayment = {
  readonly playerId: PlayerId
  readonly propertyId: CellId
  readonly amount: number
}

export type PropertyEvent =
  | (PropertyPayment & { readonly type: 'level-built'; readonly level: number })
  | (PropertyPayment & { readonly type: 'level-sold'; readonly level: number })
  | (PropertyPayment & { readonly type: 'property-mortgaged'; readonly expiryRound: number })
  | (PropertyPayment & { readonly type: 'property-redeemed' })
  | {
      readonly type: 'mortgage-expired'
      readonly propertyId: CellId
      readonly playerId: PlayerId
      readonly round: number
    }
  | { readonly type: 'assets-liquidated'; readonly playerId: PlayerId; readonly amount: number }

type PropertyPrices = {
  readonly saleRefund?: number
  readonly mortgageAdvance?: number
  readonly redemptionCost?: number
}

export type PropertyView = Property &
  PropertyPrices & {
    readonly rent?: number | null
  }

function propertyPrices(
  { mortgage, saleRefundPercent }: GameConfig,
  { price, rent }: PropertyCell
): PropertyPrices {
  return {
    ...(typeof rent !== 'number' &&
      rent.kind === 'level' &&
      saleRefundPercent !== undefined && {
        saleRefund: proceeds(rent.buildCost, saleRefundPercent),
      }),
    ...(mortgage && {
      mortgageAdvance: proceeds(price, mortgage.advancePercent),
      redemptionCost: redemptionCost(price, mortgage),
    }),
  }
}

function validPrices(cell: PropertyCell): boolean {
  const { price, rent } = cell
  return (
    isValidAmount(price) &&
    (typeof rent === 'number' || rent?.kind !== 'level' || isValidAmount(rent.buildCost))
  )
}

export function publicProperties(
  mode: Mode,
  state: GameState
): Readonly<Record<CellId, PropertyView>> {
  if (propertySettingsError(state.config)) {
    return {}
  }
  const entries: [CellId, PropertyView][] = []
  for (const cell of state.config.board) {
    if (!isProperty(cell)) {
      continue
    }
    const title = state.properties[cell.id]
    if (!title || !validPrices(cell)) {
      continue
    }
    const { ownerId, level, mortgageExpiryRound } = title
    entries.push([
      cell.id,
      {
        ownerId,
        ...(level !== undefined && { level }),
        ...(mortgageExpiryRound !== undefined && { mortgageExpiryRound }),
        ...(typeof cell.rent !== 'number' || state.config.mortgage
          ? { rent: propertyRent(mode, state, cell) }
          : {}),
        ...propertyPrices(state.config, cell),
      },
    ])
  }
  return Object.fromEntries(entries)
}

export type PropertyOption = {
  action: PropertyAction
  groupId: GroupId
  amount: number
  balance: number | null
}

function propertyGroups(state: PlayingState): Map<GroupId, PropertyCell[]> | null {
  const { board, mortgage, saleRefundPercent } = state.config
  const { properties, round } = state
  if (propertySettingsError(state.config)) {
    return null
  }
  const groups = new Map<GroupId, PropertyCell[]>()
  for (const cell of board) {
    if (!isProperty(cell)) {
      continue
    }
    const title = properties[cell.id]
    if (
      !title ||
      !validPrices(cell) ||
      (typeof cell.rent !== 'number' &&
        cell.rent.kind === 'level' &&
        saleRefundPercent === undefined) ||
      (title.ownerId !== null &&
        !state.players.some((owner) => owner.id === title.ownerId && owner.status === 'active'))
    ) {
      return null
    }
    const { level = 0, mortgageExpiryRound, ownerId } = title
    const { rent } = cell
    if (
      !isValidAmount(level) ||
      (level > 0 &&
        (ownerId === null ||
          typeof rent === 'number' ||
          rent.kind !== 'level' ||
          level >= rent.amounts.length)) ||
      (mortgageExpiryRound !== undefined &&
        (!mortgage ||
          ownerId === null ||
          !Number.isSafeInteger(mortgageExpiryRound) ||
          mortgageExpiryRound <= round))
    ) {
      return null
    }
    const group = groups.get(cell.groupId) ?? []
    group.push(cell)
    groups.set(cell.groupId, group)
  }

  return groups
}

// Both the view and submitted commands use these same per-title quotes.
export function propertyOptions(
  mode: Mode,
  state: PlayingState,
  seat: number
): PropertyOption[] | null {
  const groups = propertyGroups(state)
  if (!groups) {
    return null
  }
  const { mortgage } = state.config
  const { properties, round, turn } = state
  const player = state.players[seat]
  const options: PropertyOption[] = []
  for (const [groupId, cells] of groups) {
    const titles = cells.map((cell) => properties[cell.id])
    const levels = titles.map((title) => title.level ?? 0)
    const minLevel = Math.min(...levels)
    const maxLevel = Math.max(...levels)
    const complete = titles.every(
      (title) => title.ownerId === titles[0].ownerId && title.mortgageExpiryRound === undefined
    )
    if (maxLevel - minLevel > 1 || (maxLevel > 0 && !complete)) {
      return null
    }

    for (const cell of cells) {
      const { id: propertyId, rent } = cell
      const { ownerId, level = 0, mortgageExpiryRound } = properties[propertyId]
      if (ownerId !== player.id) {
        continue
      }
      function offer(type: PropertyAction['type'], amount: number) {
        if (mode.canManageProperty?.(type, state.decision.type) !== true) {
          return
        }
        const charge = type === 'build' || type === 'redeem'
        const balance = charge ? debit(player.cash, amount) : credit(player.cash, amount)
        if (charge || balance !== null) {
          options.push({ action: { type, propertyId }, amount, groupId, balance })
        }
      }

      const { mortgageAdvance, redemptionCost, saleRefund } = propertyPrices(state.config, cell)
      if (mortgageExpiryRound !== undefined && redemptionCost !== undefined) {
        offer('redeem', redemptionCost)
        continue
      }
      if (
        mortgage &&
        mortgageAdvance &&
        maxLevel === 0 &&
        Number.isSafeInteger(round + mortgage.durationRounds)
      ) {
        offer('mortgage', mortgageAdvance)
      }
      if (
        typeof rent !== 'number' &&
        rent.kind === 'level' &&
        complete &&
        saleRefund !== undefined
      ) {
        if (
          level === minLevel &&
          level + 1 < rent.amounts.length &&
          !turn.builtGroupIds?.includes(groupId)
        ) {
          offer('build', rent.buildCost)
        }
        if (level > 0 && level === maxLevel) {
          offer('sell-level', saleRefund)
        }
      }
    }
  }
  return options
}

export function applyPropertyAction(
  state: PlayingState,
  seat: number,
  option: PropertyOption
): Result {
  const { action, amount, balance, groupId } = option
  const { propertyId, type } = action
  if (balance === null) {
    return { ok: false, error: { code: 'insufficient-funds' } }
  }
  const player = state.players[seat]
  const payment = { playerId: player.id, propertyId, amount }
  const property = state.properties[propertyId]
  let turn = state.turn
  let updated: Property
  let event: PropertyEvent
  switch (type) {
    case 'build':
    case 'sell-level': {
      const level = (property.level ?? 0) + (type === 'build' ? 1 : -1)
      if (type === 'build') {
        turn = { ...turn, builtGroupIds: [...(turn.builtGroupIds ?? []), groupId] }
      }
      updated = { ownerId: player.id, ...(level > 0 && { level }) }
      event = { type: type === 'build' ? 'level-built' : 'level-sold', ...payment, level }
      break
    }
    case 'mortgage': {
      if (!state.config.mortgage) {
        return { ok: false, error: { code: 'invalid-state' } }
      }
      const expiryRound = state.round + state.config.mortgage.durationRounds
      updated = { ownerId: player.id, mortgageExpiryRound: expiryRound }
      event = { type: 'property-mortgaged', ...payment, expiryRound }
      break
    }
    case 'redeem':
      updated = { ownerId: player.id }
      event = { type: 'property-redeemed', ...payment }
      break
  }
  return {
    ok: true,
    state: {
      ...state,
      turn,
      players: state.players.with(seat, { ...player, cash: balance }),
      properties: { ...state.properties, [propertyId]: updated },
    },
    events: [event],
  }
}

export function expireMortgages(
  properties: Properties,
  round: number,
  events: GameEvent[]
): Properties {
  const next = { ...properties }
  for (const [propertyId, { mortgageExpiryRound, ownerId }] of Object.entries(properties)) {
    if (mortgageExpiryRound === round && ownerId !== null) {
      next[propertyId] = { ownerId: null }
      events.push({ type: 'mortgage-expired', playerId: ownerId, propertyId, round })
    }
  }
  return next
}

// Check the maximum possible payment before committing a bill, then use the same
// calculation on exit. Selling or pledging assets converts part of this sum to cash.
export function getLiquidation(state: PlayingState, seat: number, bill: Bill | null) {
  const player = state.players[seat]
  let amount = 0
  for (const cell of state.config.board) {
    if (!isProperty(cell)) {
      continue
    }
    const title = state.properties[cell.id]
    if (title.ownerId !== player.id || title.mortgageExpiryRound !== undefined) {
      continue
    }
    const { saleRefund = 0, mortgageAdvance = 0 } = propertyPrices(state.config, cell)
    amount += (title.level ?? 0) * saleRefund + mortgageAdvance
  }
  const cash = credit(player.cash, amount)
  if (cash === null) {
    return null
  }
  const settlement = bill ? getSettlement(state, seat, bill, cash) : null
  if (bill && !settlement) {
    return null
  }
  return { amount, cash, settlement }
}
