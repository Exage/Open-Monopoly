import assert from 'node:assert/strict'
import test from 'node:test'
import { randomInt, rollDice } from '../dist/random.js'
import { opened } from './first-turn.ts'

test('seed 42 reproduces the same dice and saved states across counter wraparound', () => {
  let state = 42
  for (const expected of [
    { dice: [1, 5], randomState: 1013904284 },
    { dice: [6, 6], randomState: 2027808526 },
    { dice: [4, 4], randomState: 3041712768 },
    { dice: [4, 3], randomState: 4055617010 },
    { dice: [4, 1], randomState: 774553956 },
  ]) {
    const roll = rollDice(state)
    assert.deepEqual(roll, expected)
    state = roll.randomState
  }
})

test('a JSON round trip resumes the dice sequence without advancing the original snapshot', () => {
  const first = rollDice(opened.state.randomState)
  const saved = { ...opened.state, randomState: first.randomState }
  const restored = JSON.parse(JSON.stringify(saved))

  assert.deepEqual(rollDice(restored.randomState), rollDice(first.randomState))
  assert.deepEqual(rollDice(opened.state.randomState), first)
})

test('a bounded draw and a dice roll share the same sequence', () => {
  const draw = randomInt(42, 7)
  assert.deepEqual(draw, { value: 3, randomState: 2654435811 })
  assert.deepEqual(rollDice(draw.randomState), { dice: [5, 6], randomState: 3668340053 })
})

test('interleaved matches advance independently at both seed boundaries', () => {
  const a = rollDice(0)
  const b = rollDice(0xffffffff)
  assert.deepEqual(a, { dice: [5, 4], randomState: 1013904242 })
  assert.deepEqual(b, { dice: [2, 1], randomState: 1013904241 })
  assert.deepEqual(rollDice(a.randomState), { dice: [5, 2], randomState: 2027808484 })
  assert.deepEqual(rollDice(b.randomState), { dice: [6, 3], randomState: 2027808483 })
})

test('a discarded sample advances the counter before the next die', () => {
  // The first increment wraps to zero, which mixes to zero and falls below the threshold.
  assert.deepEqual(rollDice(1640531527), rollDice(0))
})

test('invalid states and bounds cannot be silently truncated', () => {
  for (const state of [-1, 0.5, 2 ** 32, NaN, Infinity]) {
    assert.throws(() => rollDice(state), RangeError)
  }
  for (const bound of [0, -1, 1.5, 2 ** 32 + 1, NaN, Infinity]) {
    assert.throws(() => randomInt(0, bound), RangeError)
  }
})
