import assert from 'node:assert/strict'
import test from 'node:test'
import { Config } from '../../src/index.ts'

test('config defaults match the documented contract', () => {
  const resolved = Config({} as never) as unknown as Record<string, unknown>
  assert.equal(resolved.paused, false)
  assert.equal(resolved.evaluate, 'disabled')
  assert.equal(resolved.approval, 'high-risk')
  assert.equal(resolved.allowPrivateNetwork, true)
  assert.equal(resolved.debugPort, 9222)
  assert.equal(resolved.devtoolsFrontend, 'auto')
  assert.equal(resolved.frontendPort, 8787)
  assert.equal(resolved.audit, true)
  assert.equal(resolved.maxTabs, 5)
  assert.equal(resolved.snapshotMaxNodes, 800)
  assert.equal(resolved.pollHoldMs, 25000)
})

test('config rejects unknown evaluate modes', () => {
  assert.throws(() => Config({ evaluate: 'sometimes' } as never))
})
