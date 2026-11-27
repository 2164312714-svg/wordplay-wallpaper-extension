import assert from 'node:assert/strict'
import test from 'node:test'
import * as storage from '../src/core/storage.js'

test('selection storage exposes atomic apply and clear operations', async () => {
  assert.equal(typeof storage.commitSelection, 'function')
  assert.equal(typeof storage.clearSelection, 'function')
  await assert.rejects(storage.commitSelection({ version: 1, kind: 'web' }), { name: 'TypeError' })
})
