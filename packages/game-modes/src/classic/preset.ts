import type { Preset } from '@open-monopoly/game-engine'

const propertyRules = {
  auctionStep: 10,
  tradeLimit: 2,
  mortgage: { advancePercent: 50, redemptionPercent: 55, durationRounds: 3 },
  saleRefundPercent: 50,
} as const

const park = {
  id: 'park',
  type: 'property',
  groupId: 'green',
  price: 60,
  rent: { kind: 'level', amounts: [15, 60, 120, 180], fullSetRent: 15, buildCost: 40 },
} as const

export const classicPreset = {
  config: {
    ...propertyRules,
    board: [
      { id: 'start', type: 'start', config: { landingReward: 5 } },
      { id: 'square', type: 'empty' },
      park,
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
    {
      id: 'garden',
      type: 'property',
      groupId: 'green',
      price: 40,
      rent: { kind: 'level', amounts: [10, 40, 80, 120], fullSetRent: 20, buildCost: 40 },
    },
    { ...park, rent: { ...park.rent, fullSetRent: 30 } },
    {
      id: 'market',
      type: 'property',
      groupId: 'amber',
      price: 80,
      rent: { kind: 'roll', multiplier: 4 },
    },
    {
      id: 'arcade',
      type: 'property',
      groupId: 'amber',
      price: 100,
      rent: { kind: 'roll', multiplier: 5 },
    },
    {
      id: 'pier',
      type: 'property',
      groupId: 'blue',
      price: 120,
      rent: { kind: 'ownership-count', amounts: [30, 60, 90] },
    },
    {
      id: 'marina',
      type: 'property',
      groupId: 'blue',
      price: 140,
      rent: { kind: 'ownership-count', amounts: [35, 70, 105] },
    },
    {
      id: 'lighthouse',
      type: 'property',
      groupId: 'blue',
      price: 160,
      rent: { kind: 'ownership-count', amounts: [40, 80, 120] },
    },
  ],
  groups: ['green', 'amber', 'blue'],
} as const

const festival = {
  groups: harbor.groups,
  board: [
    ...harbor.board,
    { id: 'fine', type: 'penalty', config: { amount: 25 } },
    {
      id: 'raffle',
      type: 'chance',
      config: {
        outcomes: [
          { weight: 2, effect: { kind: 'credit', amount: 30 } },
          { weight: 1, effect: { kind: 'bill', amount: 15 } },
          { weight: 1, effect: { kind: 'move', targetId: 'park', resolveLanding: true } },
        ],
      },
    },
  ],
} as const

export const configurableClassicPreset = {
  config: {
    ...propertyRules,
    ...harbor,
    minPlayers: 2,
    maxPlayers: 6,
    startingCash: 200,
    lapIncome: 10,
    startingOwnership: { kind: 'none' },
    timers: {
      roll: 30_000,
      purchase: 15_000,
      payment: 60_000,
      bid: 15_000,
      trade: 30_000,
      'cell-choice': 20_000,
    },
  },
  editable: [
    { key: 'minPlayers', min: 2, max: 6 },
    { key: 'maxPlayers', min: 2, max: 6 },
    { key: 'startingCash', min: 0, max: 1000 },
    { key: 'lapIncome', min: 0, max: 100 },
    { key: 'propertyPrices', min: 0, max: 500 },
    { key: 'propertyRents', min: 0, max: 500 },
    { key: 'auctionStep', min: 1, max: 100 },
    { key: 'tradeLimit', min: 0, max: 5 },
    { key: 'startingOwnership', maxPerPlayer: 3 },
    { key: 'timers', min: 1, max: 300_000 },
    {
      key: 'boardId',
      options: {
        classic: { board: classicPreset.config.board, groups: classicPreset.config.groups },
        harbor,
        festival,
      },
    },
  ],
} as const satisfies Preset
