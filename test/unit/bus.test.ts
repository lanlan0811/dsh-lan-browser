import assert from 'node:assert/strict'
import test from 'node:test'
import { BrowserBus } from '../../src/bus.ts'

test('request → poll → report resolves the caller value', async () => {
  const bus = new BrowserBus(1000)
  const controller = new AbortController()
  const pending = bus.request('s1', 'tabs', {}, 2000, controller.signal)
  const polled = await bus.poll(new AbortController().signal)
  assert.equal(polled.commands.length, 1)
  const command = polled.commands[0]
  assert.ok(command)
  assert.equal(command.op, 'tabs')
  bus.report({ id: command.id, ok: true, value: { tabs: [] }, meta: { tabs: [] } })
  assert.deepEqual(await pending, { tabs: [] })
})

test('request times out with TIMEOUT', async () => {
  const bus = new BrowserBus(1000)
  const pending = bus.request('s1', 'tabs', {}, 30, new AbortController().signal)
  await assert.rejects(pending, (error: unknown) => (error as { code?: string }).code === 'TIMEOUT')
})

test('caller abort marks the command cancelled for the next poll', async () => {
  const bus = new BrowserBus(1000)
  const controller = new AbortController()
  const pending = bus.request('s1', 'tabs', {}, 2000, controller.signal)
  const polled = await bus.poll(new AbortController().signal)
  const id = polled.commands[0]?.id
  assert.ok(id)
  controller.abort()
  await assert.rejects(pending, (error: unknown) => (error as { code?: string }).code === 'CANCELLED')
  const next = await bus.poll(new AbortController().signal)
  assert.deepEqual(next.cancelled, [id])
})

test('poll holds until the hold elapses when idle', async () => {
  const bus = new BrowserBus(40)
  const started = Date.now()
  const polled = await bus.poll(new AbortController().signal)
  assert.equal(polled.commands.length, 0)
  assert.ok(Date.now() - started >= 30)
})

test('report updates the tab index and ignores unknown ids', () => {
  const bus = new BrowserBus(1000)
  bus.report({
    id: 'unknown',
    ok: true,
    meta: { tabs: [{ tabId: 't1', sessionId: 's1', url: 'https://example.com/', title: 'Example', loading: false }] },
  })
  assert.equal(bus.tabs().length, 1)
  assert.equal(bus.tabs()[0]?.url, 'https://example.com/')
  assert.deepEqual(bus.report({ id: 'nope', ok: true }), { ok: true })
})
