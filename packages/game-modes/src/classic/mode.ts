import type { DrawOutcome, JsonValue, Mode } from '@open-monopoly/game-engine'

function isConfigObject(value: JsonValue): value is Readonly<Record<string, JsonValue>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export const classicMode = {
  id: 'classic',
  version: 8,
  rollDirection: 'forward',
  countMortgagedForRent: true,
  canManageProperty(action, decision) {
    return (
      decision === 'roll' ||
      ((decision === 'purchase' || decision === 'payment') &&
        (action === 'sell-level' || action === 'mortgage'))
    )
  },
  onProperty({ actorId, ownerId, rent }) {
    if (ownerId === null) {
      return 'purchase'
    }
    return ownerId === actorId || rent === 0 ? 'finish' : 'rent'
  },
  onTimeout(decisionType) {
    switch (decisionType) {
      case 'purchase':
        return 'decline'
      case 'bid':
        return 'withdraw'
      case 'trade':
        return 'reject'
      case 'cell-choice':
        return 'choose-default'
      case 'roll':
      case 'payment':
        return 'eliminate'
    }
  },
  canSurrender(decisionType) {
    return decisionType === 'roll' || decisionType === 'purchase' || decisionType === 'payment'
  },
  getWinner(activePlayerIds) {
    return activePlayerIds.length === 1 ? activePlayerIds[0] : null
  },
  cells: {
    start: {
      validate(config) {
        return (
          isConfigObject(config) &&
          Object.keys(config).every((key) => key === 'landingReward') &&
          (config.landingReward === undefined ||
            (typeof config.landingReward === 'number' &&
              Number.isSafeInteger(config.landingReward) &&
              config.landingReward >= 0))
        )
      },
      onLand({ config }) {
        const { landingReward: amount = 0 } = config as { landingReward?: number }
        return { effect: amount === 0 ? { kind: 'finish' } : { kind: 'credit', amount } }
      },
    },
    penalty: {
      validate(config) {
        return (
          isConfigObject(config) &&
          Object.keys(config).length === 1 &&
          typeof config.amount === 'number' &&
          Number.isSafeInteger(config.amount) &&
          config.amount > 0
        )
      },
      onLand({ config }) {
        const { amount } = config as { amount: number }
        return { effect: { kind: 'bill', amount } }
      },
    },
    chance: {
      validate(config, checks) {
        return (
          isConfigObject(config) &&
          Object.keys(config).length === 1 &&
          checks?.isValidDraw(config.outcomes) === true
        )
      },
      onLand({ config }) {
        const { outcomes } = config as { outcomes: readonly DrawOutcome[] }
        return { effect: { kind: 'draw', outcomes } }
      },
    },
  },
} as const satisfies Mode
