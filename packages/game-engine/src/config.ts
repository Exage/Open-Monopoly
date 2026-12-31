import { copyCell, validateBoard, type Board, type CellId, type GroupId } from './board.js'
import type { CellRule } from './cells.js'
import { isValidAmount } from './economy.js'
import type { DecisionData } from './game.js'
import { isValidId } from './ids.js'

export type DecisionTimers = Readonly<Record<DecisionData['type'], number | null>>

export type StartingOwnership =
  { readonly kind: 'none' } | { readonly kind: 'random-per-player'; readonly count: number }

type BoardConfig = {
  readonly board: Board
  readonly groups?: readonly GroupId[]
}

type MatchSettings = {
  readonly minPlayers?: number
  readonly maxPlayers?: number
  readonly startingCash: number
  readonly lapIncome?: number
  readonly startingOwnership?: StartingOwnership
  readonly timers?: DecisionTimers | null
}

export type GameConfig = BoardConfig & MatchSettings

type Amounts = Readonly<Record<CellId, number>>

export type RoomSettings = Partial<MatchSettings> & {
  readonly boardId?: string
  readonly propertyPrices?: Amounts
  readonly propertyRents?: Amounts
}

type EditableSetting =
  | {
      readonly key:
        | 'minPlayers'
        | 'maxPlayers'
        | 'startingCash'
        | 'lapIncome'
        | 'propertyPrices'
        | 'propertyRents'
        | 'timers'
      readonly min: number
      readonly max: number
    }
  | { readonly key: 'boardId'; readonly options: Readonly<Record<string, BoardConfig>> }
  | { readonly key: 'startingOwnership'; readonly maxPerPlayer: number }

export type Preset = {
  readonly config: GameConfig
  readonly editable: readonly EditableSetting[]
}

type ConfigError = {
  field: keyof GameConfig | keyof RoomSettings | 'preset' | 'overrides' | 'playerIds'
}

function isRecord(value: unknown): boolean {
  return (
    value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
  )
}

function isValidSetting(rule: EditableSetting): boolean {
  switch (rule?.key) {
    case 'boardId':
      return (
        isRecord(rule.options) &&
        Object.keys(rule.options).length > 0 &&
        Object.entries(rule.options).every(
          ([id, option]) => isValidId(id) && Array.isArray(option?.board)
        )
      )
    case 'startingOwnership':
      return Number.isSafeInteger(rule.maxPerPlayer) && rule.maxPerPlayer > 0
    case 'minPlayers':
    case 'maxPlayers':
    case 'startingCash':
    case 'lapIncome':
    case 'propertyPrices':
    case 'propertyRents':
    case 'timers':
      return (
        isValidAmount(rule.min) &&
        isValidAmount(rule.max) &&
        rule.min <= rule.max &&
        (rule.key !== 'timers' || rule.min > 0) &&
        ((rule.key !== 'minPlayers' && rule.key !== 'maxPlayers') || rule.min >= 2)
      )
    default:
      return false
  }
}

export function isValidTimers(
  timers: DecisionTimers | null,
  min = 1,
  max = Number.MAX_SAFE_INTEGER
): boolean {
  if (timers === null) {
    return true
  }
  if (!isRecord(timers)) {
    return false
  }
  const durations = [timers.roll, timers.purchase, timers.payment]
  return (
    Object.keys(timers).length === durations.length &&
    durations.every((ms) => ms === null || (Number.isSafeInteger(ms) && ms >= min && ms <= max))
  )
}

function isValidOwnership(value: StartingOwnership | undefined): value is StartingOwnership {
  if (!value || !isRecord(value)) {
    return false
  }
  if (value.kind === 'none') {
    return Object.keys(value).length === 1
  }
  return (
    value.kind === 'random-per-player' &&
    Object.keys(value).length === 2 &&
    Number.isSafeInteger(value.count) &&
    value.count > 0
  )
}

function applyOverrides(
  preset: Preset,
  overrides: RoomSettings | undefined
): { config: GameConfig; prices: Map<CellId, number>; rents: Map<CellId, number> } | ConfigError {
  if (!isRecord(preset?.config) || !Array.isArray(preset.editable)) {
    return { field: 'preset' }
  }
  const config = { ...preset.config }
  const rules = new Map<string, EditableSetting>()
  for (const rule of preset.editable) {
    if (!isValidSetting(rule) || rules.has(rule.key)) {
      return { field: 'preset' }
    }
    rules.set(rule.key, rule)
  }
  if (overrides !== undefined && (!isRecord(overrides) || rules.size === 0)) {
    return { field: 'overrides' }
  }
  const prices = new Map<CellId, number>()
  const rents = new Map<CellId, number>()
  const settings = overrides ?? {}
  for (const key of Object.keys(settings)) {
    const rule = rules.get(key)
    if (!rule) {
      return { field: 'overrides' }
    }
    switch (rule.key) {
      case 'timers': {
        const { timers } = settings
        if (timers === undefined || !isValidTimers(timers, rule.min, rule.max)) {
          return { field: 'timers' }
        }
        config.timers = timers
        break
      }
      case 'boardId': {
        const { boardId } = settings
        if (boardId === undefined || !isValidId(boardId) || !Object.hasOwn(rule.options, boardId)) {
          return { field: 'boardId' }
        }
        const selected = rule.options[boardId]
        config.board = selected.board
        config.groups = selected.groups
        break
      }
      case 'startingOwnership': {
        const value = settings.startingOwnership
        if (
          !isValidOwnership(value) ||
          (value.kind === 'random-per-player' && value.count > rule.maxPerPlayer)
        ) {
          return { field: 'startingOwnership' }
        }
        config.startingOwnership = value
        break
      }
      case 'propertyPrices':
      case 'propertyRents': {
        const value = settings[rule.key]
        if (value === undefined || !isRecord(value)) {
          return { field: rule.key }
        }
        const amounts = rule.key === 'propertyPrices' ? prices : rents
        for (const [id, amount] of Object.entries(value)) {
          if (!isValidAmount(amount) || amount < rule.min || amount > rule.max) {
            return { field: rule.key }
          }
          amounts.set(id, amount)
        }
        break
      }
      default: {
        const value = settings[rule.key]
        if (value === undefined || !isValidAmount(value) || value < rule.min || value > rule.max) {
          return { field: rule.key }
        }
        config[rule.key] = value
      }
    }
  }

  return { config, prices, rents }
}

export function resolveConfig(
  preset: Preset,
  overrides: RoomSettings | undefined,
  playerCount: number,
  startRule?: CellRule
): { config: GameConfig; startId: CellId; propertyIds: CellId[] } | ConfigError {
  const resolved = applyOverrides(preset, overrides)
  if ('field' in resolved) {
    return resolved
  }
  const { config, prices, rents } = resolved
  const {
    board,
    groups,
    minPlayers = 2,
    maxPlayers = Number.MAX_SAFE_INTEGER,
    startingCash,
    lapIncome,
    startingOwnership,
    timers,
    ...unsupported
  } = config
  if (Object.keys(unsupported).length > 0) {
    return { field: 'preset' }
  }
  if (!Number.isSafeInteger(minPlayers) || minPlayers < 2) {
    return { field: 'minPlayers' }
  }
  if (!Number.isSafeInteger(maxPlayers) || maxPlayers < minPlayers) {
    return { field: 'maxPlayers' }
  }
  if (playerCount < minPlayers || playerCount > maxPlayers) {
    return { field: 'playerIds' }
  }
  if (!isValidAmount(startingCash)) {
    return { field: 'startingCash' }
  }
  if (lapIncome !== undefined && !isValidAmount(lapIncome)) {
    return { field: 'lapIncome' }
  }
  if (timers !== undefined && !isValidTimers(timers)) {
    return { field: 'timers' }
  }
  const validated = validateBoard(board, groups, startRule)
  if ('field' in validated) {
    return validated
  }
  const { startId, propertyIds } = validated
  if (
    startingOwnership !== undefined &&
    (!isValidOwnership(startingOwnership) ||
      (startingOwnership.kind === 'random-per-player' &&
        startingOwnership.count * playerCount > propertyIds.length))
  ) {
    return { field: 'startingOwnership' }
  }

  // Apply prices by ID only after the board is known, regardless of override order.
  const cells = board.map((source) => {
    const cell = copyCell(source)
    if (cell.type !== 'property') {
      return cell
    }
    const price = prices.get(cell.id) ?? cell.price
    const rent = rents.get(cell.id) ?? cell.rent
    prices.delete(cell.id)
    rents.delete(cell.id)
    return { ...cell, price, rent }
  })
  if (prices.size || rents.size) {
    return { field: prices.size ? 'propertyPrices' : 'propertyRents' }
  }
  return {
    startId,
    propertyIds,
    config: {
      board: cells,
      startingCash,
      ...(groups && { groups: [...groups] }),
      ...(config.minPlayers !== undefined && { minPlayers }),
      ...(config.maxPlayers !== undefined && { maxPlayers }),
      ...(lapIncome !== undefined && { lapIncome }),
      ...(startingOwnership && { startingOwnership: { ...startingOwnership } }),
      ...(timers !== undefined && { timers: timers && { ...timers } }),
    },
  }
}
