import type { CellId } from './board.js'
import type { PlayerId } from './game.js'

export type CellConfig = Readonly<Record<string, number>>

export type CellContext = {
  readonly actorId: PlayerId
  readonly cellId: CellId
  readonly round: number
  readonly config: CellConfig
}

export type CellOutcome = {
  readonly effect:
    | { readonly kind: 'finish' }
    | { readonly kind: 'credit'; readonly amount: number }
    | { readonly kind: 'skip-next-turn' }
}

export type CellRule = {
  validate(config: CellConfig): boolean
  onLand(ctx: CellContext): CellOutcome
}

export function isValidCellConfig(config: CellConfig | undefined, rule?: CellRule): boolean {
  if (!rule) {
    return config === undefined
  }
  if (config === undefined) {
    return rule.validate({}) === true
  }
  return (
    config !== null &&
    typeof config === 'object' &&
    Object.getPrototypeOf(config) === Object.prototype &&
    Object.values(config).every(Number.isFinite) &&
    rule.validate({ ...config }) === true
  )
}
