import { createGame } from '@open-monopoly/game-engine'
import type { Action, Input, Mode, Preset, Result, Setup } from '@open-monopoly/game-engine'

export const mode = { id: 'test', version: 1 } satisfies Mode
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

const state = opened.state satisfies JsonValue

export const roll = {
  kind: 'player',
  actorId: state.decision.actorId,
  expectedRevision: state.revision,
  decisionId: state.decision.id,
  action: { type: 'roll' },
} satisfies Input

// @ts-expect-error Only the engine supplies the dice.
export const forcedRoll: Action = { type: 'roll', dice: [6, 6] }

// @ts-expect-error A rejected input cannot publish events.
export type RejectedEvents = Extract<Result, { ok: false }>['events']
