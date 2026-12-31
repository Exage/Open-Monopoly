import assert from 'node:assert/strict'
import test from 'node:test'

test('the game modes package exposes only its root', async () => {
  await assert.rejects(import('@open-monopoly/game-modes/package.json'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  })
})
