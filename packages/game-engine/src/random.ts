export const UINT32_RANGE = 2 ** 32

export function isValidRandomState(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value < UINT32_RANGE
}

// MurmurHash3's fmix32 mixes the counter without changing the saved state.
function mix32(value: number): number {
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b)
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35)
  return (value ^ (value >>> 16)) >>> 0
}

export function randomInt(randomState: number, upperExclusive: number) {
  if (!isValidRandomState(randomState)) {
    throw new RangeError('Random state must be an unsigned 32-bit integer')
  }
  if (!Number.isInteger(upperExclusive) || upperExclusive < 1 || upperExclusive > UINT32_RANGE) {
    throw new RangeError('Upper bound must be an integer from 1 through 2^32')
  }

  // Discard the remainder so each possible result has the same number of inputs.
  const threshold = UINT32_RANGE % upperExclusive
  let value: number
  do {
    randomState = (randomState + 0x9e3779b9) >>> 0
    value = mix32(randomState)
  } while (value < threshold)

  return { value: value % upperExclusive, randomState }
}

export function rollDice(randomState: number) {
  const first = randomInt(randomState, 6)
  const second = randomInt(first.randomState, 6)
  return {
    dice: [first.value + 1, second.value + 1] as const,
    randomState: second.randomState,
  }
}
