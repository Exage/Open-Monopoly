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
    timers: null,
  },
  editable: [],
} as const satisfies Preset

const harbor = {
  board: [
    { id: 'start', type: 'start', config: { landingReward: 5 } },
    { id: 'garden', type: 'property', groupId: 'green', price: 40, rent: 10 },
    { id: 'park', type: 'property', groupId: 'green', price: 60, rent: 15 },
    { id: 'market', type: 'property', groupId: 'amber', price: 80, rent: 20 },
    { id: 'arcade', type: 'property', groupId: 'amber', price: 100, rent: 25 },
    { id: 'pier', type: 'property', groupId: 'blue', price: 120, rent: 30 },
    { id: 'marina', type: 'property', groupId: 'blue', price: 140, rent: 35 },
    { id: 'lighthouse', type: 'property', groupId: 'blue', price: 160, rent: 40 },
  ],
  groups: ['green', 'amber', 'blue'],
} as const

export const configurableClassicPreset = {
  config: {
    ...harbor,
    minPlayers: 2,
    maxPlayers: 6,
    startingCash: 200,
    lapIncome: 10,
    startingOwnership: { kind: 'none' },
    timers: { roll: 30_000, purchase: 15_000, payment: 60_000 },
  },
  editable: [
    { key: 'minPlayers', min: 2, max: 6 },
    { key: 'maxPlayers', min: 2, max: 6 },
    { key: 'startingCash', min: 0, max: 1000 },
    { key: 'lapIncome', min: 0, max: 100 },
    { key: 'propertyPrices', min: 0, max: 500 },
    { key: 'propertyRents', min: 0, max: 500 },
    { key: 'startingOwnership', maxPerPlayer: 3 },
    { key: 'timers', min: 1, max: 300_000 },
    {
      key: 'boardId',
      options: {
        classic: { board: classicPreset.config.board, groups: classicPreset.config.groups },
        harbor,
      },
    },
  ],
} as const satisfies Preset
