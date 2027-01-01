import type { Cell, CellId } from './board.js'
import { isValidAmount } from './economy.js'
import type { PlayerId, PlayingState } from './game.js'
import { collectUniqueIds, isValidId } from './ids.js'
import { randomInt, UINT32_RANGE } from './random.js'

export type JsonValue =
  null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue }

export type CellConfig = JsonValue

export type CellContext = {
  readonly actorId: PlayerId
  readonly cellId: CellId
  readonly round: number
  readonly config: CellConfig
  readonly data: JsonValue
}

type Credit = { readonly kind: 'credit'; readonly amount: number }
type SimpleEffect =
  | { readonly kind: 'finish' }
  | Credit
  | { readonly kind: 'bill'; readonly amount: number }
  | { readonly kind: 'move'; readonly targetId: CellId; readonly resolveLanding: boolean }

export type DrawOutcome = { readonly weight: number; readonly effect: SimpleEffect }
type Options = { readonly options: readonly string[]; readonly defaultId: string }
export type CellChoice = Options & { readonly type: 'cell-choice'; readonly cellId: CellId }

export type CellOutcome = {
  readonly nextData?: JsonValue
  readonly effect:
    | SimpleEffect
    | { readonly kind: 'skip-next-turn' }
    | { readonly kind: 'draw'; readonly outcomes: readonly DrawOutcome[] }
    | ({ readonly kind: 'choice' } & Options)
}

export type CellRule = {
  validate(config: CellConfig, checks?: { isValidDraw(outcomes: unknown): boolean }): boolean
  onPass?(ctx: CellContext): Credit | null
  onLand(ctx: CellContext): CellOutcome
  onChoice?(ctx: CellContext, optionId: string): CellOutcome
}

export type CellRules = Readonly<Record<string, CellRule>>

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
  )
}

// Leave room for the snapshot wrapper when copying and serializing nested cell data.
const MAX_JSON_DEPTH = 256
function isJsonValue(value: unknown, path = new Set<object>()): value is JsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return true
  }
  if (typeof value !== 'object') {
    return Number.isFinite(value)
  }
  if (path.size >= MAX_JSON_DEPTH || path.has(value)) {
    return false
  }
  const keys = Object.keys(value)
  if (Array.isArray(value)) {
    if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) {
      return false
    }
  } else if (!isRecord(value)) {
    return false
  }
  if (Reflect.ownKeys(value).length !== keys.length + Number(Array.isArray(value))) {
    return false
  }
  path.add(value)
  const valid = keys.every((key) => {
    const field = Object.getOwnPropertyDescriptor(value, key)
    return field && 'value' in field && isJsonValue(field.value, path)
  })
  path.delete(value)
  return valid
}

export function isValidCellRules(cells?: CellRules): boolean {
  return (
    cells === undefined ||
    (isRecord(cells) &&
      Reflect.ownKeys(cells).length === Object.keys(cells).length &&
      Object.entries(cells).every(
        ([key, rule]) =>
          isValidId(key) &&
          !['property', 'transfer', 'empty'].includes(key) &&
          typeof rule?.validate === 'function' &&
          typeof rule.onLand === 'function' &&
          (rule.onPass === undefined || typeof rule.onPass === 'function') &&
          (rule.onChoice === undefined || typeof rule.onChoice === 'function')
      ))
  )
}

export function cellRule(cells: CellRules | undefined, type: string): CellRule | undefined {
  return cells && Object.hasOwn(cells, type) ? cells[type] : undefined
}

type ValidTarget = (id: CellId) => boolean

export function isValidCellConfig(
  config: CellConfig | undefined,
  rule: CellRule | undefined,
  validTarget: ValidTarget
): boolean {
  if (!rule) {
    return config === undefined
  }
  const value = config === undefined ? {} : config
  return (
    isJsonValue(value) &&
    rule.validate(structuredClone(value), {
      isValidDraw: (outcomes) => isValidDraw(outcomes, validTarget),
    }) === true
  )
}

export function isValidCellStates(state: PlayingState, cells?: CellRules): boolean {
  const { cellStates, config } = state
  return (
    cellStates === undefined ||
    (isRecord(cellStates) &&
      isJsonValue(cellStates) &&
      Object.keys(cellStates).every((id) => {
        const cell = config.board.find((cell) => cell.id === id)
        return cell && cellRule(cells, cell.type)
      }))
  )
}

export function cellContext(state: PlayingState, cell: Cell): CellContext {
  const { cellStates } = state
  const config = 'config' in cell && cell.config !== undefined ? cell.config : {}
  const data = cellStates && Object.hasOwn(cellStates, cell.id) ? cellStates[cell.id] : null
  return {
    actorId: state.turn.ownerId,
    cellId: cell.id,
    round: state.round,
    config: structuredClone(config),
    data: structuredClone(data),
  }
}

export function isValidChoice({ options, defaultId }: Options, rule?: CellRule): boolean {
  return !!rule?.onChoice && collectUniqueIds(options)?.has(defaultId) === true
}

function isSimpleEffect(effect: unknown, validTarget: ValidTarget): effect is SimpleEffect {
  if (!isRecord(effect)) {
    return false
  }
  const keys = Object.keys(effect).length
  switch (effect.kind) {
    case 'finish':
      return keys === 1
    case 'credit':
    case 'bill':
      return (
        keys === 2 &&
        typeof effect.amount === 'number' &&
        isValidAmount(effect.amount) &&
        (effect.kind === 'credit' || effect.amount > 0)
      )
    case 'move':
      return (
        keys === 3 &&
        typeof effect.resolveLanding === 'boolean' &&
        typeof effect.targetId === 'string' &&
        validTarget(effect.targetId)
      )
    default:
      return false
  }
}

function isValidDraw(outcomes: unknown, validTarget: ValidTarget): boolean {
  if (!Array.isArray(outcomes) || !outcomes.length) {
    return false
  }
  let total = 0
  for (const outcome of outcomes) {
    if (
      !isRecord(outcome) ||
      Object.keys(outcome).length !== 2 ||
      typeof outcome.weight !== 'number' ||
      !Number.isSafeInteger(outcome.weight) ||
      outcome.weight <= 0 ||
      !isSimpleEffect(outcome.effect, validTarget)
    ) {
      return false
    }
    total += outcome.weight
    if (total > UINT32_RANGE) {
      return false
    }
  }
  return true
}

export function drawEffect(randomState: number, outcomes: readonly DrawOutcome[]) {
  const total = outcomes.reduce((sum, item) => sum + item.weight, 0)
  const draw = randomInt(randomState, total)
  let end = 0
  const index = outcomes.findIndex(({ weight }) => {
    end += weight
    return draw.value < end
  })
  return { randomState: draw.randomState, index, effect: outcomes[index].effect }
}

export function isValidPass(effect: Credit | null): boolean {
  return effect === null || (effect?.kind === 'credit' && isSimpleEffect(effect, () => false))
}

export function isValidOutcome(
  outcome: CellOutcome,
  rule: CellRule,
  validTarget: ValidTarget
): boolean {
  if (
    !isRecord(outcome) ||
    !isJsonValue(outcome) ||
    !isRecord(outcome.effect) ||
    Object.keys(outcome).some((key) => key !== 'effect' && key !== 'nextData')
  ) {
    return false
  }
  const { effect } = outcome
  const keys = Object.keys(effect).length
  switch (effect.kind) {
    case 'skip-next-turn':
      return keys === 1
    case 'choice':
      return keys === 3 && isValidChoice(effect, rule)
    case 'draw':
      return keys === 2 && isValidDraw(effect.outcomes, validTarget)
    default:
      return isSimpleEffect(effect, validTarget)
  }
}
