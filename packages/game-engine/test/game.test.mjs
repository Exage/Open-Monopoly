import assert from 'node:assert/strict'
import test from 'node:test'

test('the engine loads independently and exposes only its package root', async () => {
  await assert.doesNotReject(import('@open-monopoly/game-engine'))
  await assert.rejects(import('@open-monopoly/game-engine/package.json'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  })
})
