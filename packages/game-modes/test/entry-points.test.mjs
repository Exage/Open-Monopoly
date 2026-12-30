import assert from 'node:assert/strict'
import test from 'node:test'

test('game modes can load both packages through their public entry points', async () => {
  await assert.doesNotReject(import('@open-monopoly/game-engine'))
  await assert.doesNotReject(import('@open-monopoly/game-modes'))
  await assert.rejects(import('@open-monopoly/game-modes/package.json'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  })
})
