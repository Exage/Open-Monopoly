import { isValidRandomState, rollDice } from './random.js'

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

export type PlayerView = {
  readonly matchId: string
  readonly revision: number
  readonly status: GameState['status']
  readonly round: number
  readonly board: readonly Cell[]
  readonly players: readonly Player[]
  readonly turn: Turn
  readonly decision: Decision | null
  readonly legalActions: readonly Action[]
}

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
  | { readonly code: 'invalid-state' }
  | { readonly code: 'wrong-mode' }
  | { readonly code: 'finished' }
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

function isValidTime(nowMs: number): boolean {
  return Number.isSafeInteger(nowMs) && nowMs >= 0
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

function startTurn(
  state: Omit<GameState, 'turn' | 'decision'>,
  seat: number,
  events: readonly GameEvent[] = []
): Result {
  const ownerId = state.players[seat].id
  const turnNumber = (state.round - 1) * state.players.length + seat + 1
  return {
    ok: true,
    state: {
      ...state,
      turn: { ownerId },
      decision: { id: `decision-${turnNumber}`, type: 'roll', actorId: ownerId, deadlineMs: null },
    },
    events: [...events, { type: 'turn-started', playerId: ownerId, round: state.round }],
  }
}

export function createGame(mode: Mode, setup: Setup, nowMs: number): Result {
  if (!isValidId(mode?.id) || !Number.isSafeInteger(mode.version) || mode.version < 0) {
    return { ok: false, error: { code: 'wrong-mode' } }
  }
  if (!isValidTime(nowMs)) {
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

  return startTurn(
    {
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
      randomState: seed,
      status: 'playing',
    },
    0
  )
}

function matchesMode(mode: Mode, state: GameState): boolean {
  return mode?.id === state.modeId && mode.version === state.modeVersion
}

function checkRoll(
  state: GameState,
  actorId: PlayerId
): { ok: true; seat: number; fromIndex: number } | { ok: false; error: RuleError } {
  if (state.decision?.type !== 'roll') {
    return { ok: false, error: { code: 'illegal-action' } }
  }
  const seat = state.players.findIndex((player) => player.id === actorId)
  const player = state.players[seat]
  if (
    actorId !== state.decision.actorId ||
    actorId !== state.turn.ownerId ||
    player?.status !== 'active'
  ) {
    return { ok: false, error: { code: 'wrong-actor' } }
  }

  const fromIndex = state.config.board.findIndex((cell) => cell.id === player.position)
  if (
    fromIndex === -1 ||
    !isValidRandomState(state.randomState) ||
    !Number.isSafeInteger(state.revision + 1)
  ) {
    return { ok: false, error: { code: 'invalid-state' } }
  }
  return { ok: true, seat, fromIndex }
}

export function getPlayerView(mode: Mode, state: GameState, viewer: PlayerId | null): PlayerView {
  if (!matchesMode(mode, state)) {
    throw new Error('wrong-mode')
  }
  const { decision } = state
  const canRoll = state.status === 'playing' && viewer !== null && checkRoll(state, viewer).ok
  return {
    matchId: state.matchId,
    revision: state.revision,
    status: state.status,
    round: state.round,
    board: state.config.board.map(({ id, type }) => ({ id, type })),
    players: state.players.map(({ id, status, cash, position }) => ({
      id,
      status,
      cash,
      position,
    })),
    turn: { ownerId: state.turn.ownerId },
    decision: decision
      ? {
          id: decision.id,
          type: decision.type,
          actorId: decision.actorId,
          deadlineMs: decision.deadlineMs,
        }
      : null,
    legalActions: canRoll ? [{ type: 'roll' }] : [],
  }
}

export function execute(mode: Mode, state: GameState, input: Input, nowMs: number): Result {
  if (!matchesMode(mode, state)) {
    return { ok: false, error: { code: 'wrong-mode' } }
  }
  if (state.status !== 'playing') {
    return { ok: false, error: { code: 'finished' } }
  }
  if (input?.kind !== 'player') {
    return { ok: false, error: { code: 'illegal-action' } }
  }
  if (input.expectedRevision !== state.revision) {
    return { ok: false, error: { code: 'stale-revision' } }
  }
  if (!state.decision || input.decisionId !== state.decision.id) {
    return { ok: false, error: { code: 'stale-decision' } }
  }
  const { actorId, action } = input
  const roll = checkRoll(state, actorId)
  if (!roll.ok) {
    return roll
  }
  if (!isValidTime(nowMs)) {
    return invalidConfig('nowMs')
  }
  if (action?.type !== 'roll' || Object.keys(action).length !== 1) {
    return { ok: false, error: { code: 'illegal-action' } }
  }

  const { seat, fromIndex } = roll
  const player = state.players[seat]
  const { board } = state.config
  const { dice, randomState } = rollDice(state.randomState)
  const to = board[(fromIndex + dice[0] + dice[1]) % board.length].id
  const nextSeat = (seat + 1) % state.players.length
  const next = structuredClone(state)
  return startTurn(
    {
      ...next,
      players: next.players.with(seat, { ...player, position: to }),
      round: state.round + (nextSeat === 0 ? 1 : 0),
      revision: state.revision + 1,
      randomState,
    },
    nextSeat,
    [
      { type: 'dice-rolled', playerId: actorId, dice },
      { type: 'moved', playerId: actorId, from: player.position, to },
    ]
  )
}
