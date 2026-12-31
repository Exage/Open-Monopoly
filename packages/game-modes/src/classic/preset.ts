import type { Preset } from '@open-monopoly/game-engine'

export const classicPreset = {
  config: {
    board: [
      { id: 'start', type: 'start', config: { landingReward: 5 } },
      { id: 'square', type: 'empty' },
      { id: 'park', type: 'property', groupId: 'green', price: 60, rent: 15 },
      { id: 'bridge', type: 'empty' },
    ],
    groups: ['green'],
    startingCash: 100,
    lapIncome: 10,
  },
  editable: [],
} as const satisfies Preset
