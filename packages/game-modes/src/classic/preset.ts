import type { Preset } from '@open-monopoly/game-engine'

export const classicPreset = {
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
} as const satisfies Preset
