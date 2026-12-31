import type { Mode } from '@open-monopoly/game-engine'

export const classicMode = {
  id: 'classic',
  version: 4,
  rollDirection: 'forward',
  onProperty({ actorId, ownerId, rent }) {
    if (ownerId === null) {
      return 'purchase'
    }
    return ownerId === actorId || rent === 0 ? 'finish' : 'rent'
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
          Object.keys(config).every((key) => key === 'landingReward') &&
          (config.landingReward === undefined ||
            (Number.isSafeInteger(config.landingReward) && config.landingReward >= 0))
        )
      },
      onLand({ config }) {
        const amount = config.landingReward ?? 0
        return { effect: amount === 0 ? { kind: 'finish' } : { kind: 'credit', amount } }
      },
    },
  },
} as const satisfies Mode
