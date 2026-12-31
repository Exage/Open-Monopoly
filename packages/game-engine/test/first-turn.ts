import { createGame, execute, getPlayerView } from '@open-monopoly/game-engine'
import type {
  Action,
  GameState,
  Input,
  Mode,
  PlayerView,
  Preset,
  Result,
  Setup,
} from '@open-monopoly/game-engine'

export const mode = {
  id: 'test',
  version: 1,
  onDouble: () => ({ kind: 'end-turn' }),
} satisfies Mode
const preset = {
  config: {
    board: [
      { id: 'start', type: 'start' },
      { id: 'square', type: 'empty' },
      { id: 'park', type: 'empty' },
      { id: 'bridge', type: 'empty' },
    ],
    startingCash: 100,
  },
  editable: [],
} satisfies Preset

export const setup = { matchId: 'match-1', playerIds: ['A', 'B'], seed: 42, preset } satisfies Setup
export const opened = createGame(mode, setup, 1000)
if (!opened.ok) {
  throw new Error(opened.error.code)
}

type JsonValue =
  null | boolean | number | string | readonly JsonValue[] | { [key: string]: JsonValue }

export function rollInput(state: GameState, rules: Mode = mode): Input {
  if (state.status !== 'playing') {
    throw new Error('Expected a match in progress')
  }
  const actorId = state.turn.ownerId
  const view: PlayerView = getPlayerView(rules, state, actorId)
  const action = view.legalActions.find((action) => action.type === 'roll')
  if (!view.decision || !action) {
    throw new Error('Expected a roll for the current player')
  }
  return {
    kind: 'player',
    actorId,
    expectedRevision: view.revision,
    decisionId: view.decision.id,
    action,
  }
}

const state = opened.state satisfies JsonValue
export const roll = rollInput(state)
export const rolled = execute(mode, state, roll, 2000)
if (!rolled.ok) {
  throw new Error(rolled.error.code)
}

// @ts-expect-error Only the engine supplies the dice.
export const forcedRoll: Action = { type: 'roll', dice: [6, 6] }

// @ts-expect-error A rejected input cannot publish events.
export type RejectedEvents = Extract<Result, { ok: false }>['events']
