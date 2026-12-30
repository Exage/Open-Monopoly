import { isValidRandomState } from './random.js'

export type PlayerId = string
export type CellId = string

export type Mode = {
  readonly id: string
  readonly version: number
}

export type Cell = {
  readonly id: CellId
  readonly type: 'start' | 'empty'
}

export type GameConfig = {
  readonly board: readonly Cell[]
  readonly startingCash: number
}

export type Preset = {
  readonly config: GameConfig
  readonly editable: readonly []
}

export type Setup = {
  readonly matchId: string
  readonly playerIds: readonly PlayerId[]
  readonly seed: number
  readonly preset: Preset
}

export type Player = {
  readonly id: PlayerId
  readonly status: 'active'
  readonly cash: number
  readonly position: CellId
}

export type Turn = {
  readonly ownerId: PlayerId
}

export type Decision = {
  readonly id: string
  readonly type: 'roll'
  readonly actorId: PlayerId
  readonly deadlineMs: null
}

export type GameState = {
  readonly matchId: string
  readonly revision: number
  readonly modeId: Mode['id']
  readonly modeVersion: Mode['version']
  readonly config: GameConfig
  readonly players: readonly Player[]
  readonly round: number
  readonly turn: Turn
  readonly decision: Decision
  readonly randomState: number
  readonly status: 'playing'
}

export type Action = { readonly type: 'roll' }

export type Input = {
  readonly kind: 'player'
  readonly actorId: PlayerId
  readonly expectedRevision: number
  readonly decisionId: string
  readonly action: Action
}

export type GameEvent =
  | { readonly type: 'turn-started'; readonly playerId: PlayerId; readonly round: number }
  | {
      readonly type: 'dice-rolled'
      readonly playerId: PlayerId
      readonly dice: readonly [number, number]
    }
  | {
      readonly type: 'moved'
      readonly playerId: PlayerId
      readonly from: CellId
      readonly to: CellId
    }

type ConfigField = keyof Setup | keyof GameConfig | 'nowMs' | 'overrides'

export type RuleError =
  | { readonly code: 'invalid-config'; readonly field: ConfigField }
  | { readonly code: 'wrong-mode' }
  | { readonly code: 'stale-revision' }
  | { readonly code: 'stale-decision' }
  | { readonly code: 'wrong-actor' }
  | { readonly code: 'illegal-action' }

export type Result =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: RuleError }

function invalidConfig(field: ConfigField): Result {
  return { ok: false, error: { code: 'invalid-config', field } }
}

function isValidId(id: string): boolean {
  return typeof id === 'string' && id.trim().length > 0
}

function hasUniqueIds(ids: readonly string[]): boolean {
  const seen = new Set<string>()
  for (const id of ids) {
    if (!isValidId(id) || seen.has(id)) {
      return false
    }
    seen.add(id)
  }
  return true
}

export function createGame(mode: Mode, setup: Setup, nowMs: number): Result {
  if (!isValidId(mode?.id) || !Number.isSafeInteger(mode.version) || mode.version < 0) {
    return { ok: false, error: { code: 'wrong-mode' } }
  }
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) {
    return invalidConfig('nowMs')
  }
  if (!isValidId(setup?.matchId)) {
    return invalidConfig('matchId')
  }

  const { matchId, playerIds, seed, preset } = setup
  if (!Array.isArray(playerIds) || playerIds.length < 2 || !hasUniqueIds(playerIds)) {
    return invalidConfig('playerIds')
  }
  if (!isValidRandomState(seed)) {
    return invalidConfig('seed')
  }
  if (!preset?.config || !Array.isArray(preset.editable) || preset.editable.length !== 0) {
    return invalidConfig('preset')
  }
  if ('overrides' in setup) {
    return invalidConfig('overrides')
  }

  const { board, startingCash } = preset.config
  if (!Number.isSafeInteger(startingCash) || startingCash < 0) {
    return invalidConfig('startingCash')
  }
  if (
    !Array.isArray(board) ||
    !hasUniqueIds(board.map((cell) => cell?.id)) ||
    board.some((cell) => cell.type !== 'start' && cell.type !== 'empty')
  ) {
    return invalidConfig('board')
  }
  const starts = board.filter((cell) => cell.type === 'start')
  if (starts.length !== 1) {
    return invalidConfig('board')
  }

  const ownerId = playerIds[0]
  const state: GameState = {
    matchId,
    revision: 0,
    modeId: mode.id,
    modeVersion: mode.version,
    config: { startingCash, board: board.map(({ id, type }) => ({ id, type })) },
    players: playerIds.map((id) => ({
      id,
      status: 'active',
      cash: startingCash,
      position: starts[0].id,
    })),
    round: 1,
    turn: { ownerId },
    decision: { id: 'decision-1', type: 'roll', actorId: ownerId, deadlineMs: null },
    randomState: seed,
    status: 'playing',
  }

  return {
    ok: true,
    state,
    events: [{ type: 'turn-started', playerId: ownerId, round: state.round }],
  }
}
