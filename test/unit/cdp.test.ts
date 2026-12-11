import assert from 'node:assert/strict'
import test from 'node:test'
import { matchTarget, devtoolsUrl, type TargetInfo } from '../../src/cdp.ts'

const target = (overrides: Partial<TargetInfo>): TargetInfo => ({
  id: 'T1',
  type: 'webview',
  title: 'Example Domain',
  url: 'https://example.com/',
  webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/T1',
  ...overrides,
})

test('matchTarget prefers exact URL, then title, then a sole guest', () => {
  const targets = [
    target({ id: 'A', url: 'about:blank#lease' }),
    target({ id: 'B', url: 'https://example.com/', title: 'Example' }),
    target({ id: 'C', type: 'page', url: 'dsh-app://app/' }),
  ]
  assert.equal(matchTarget(targets, 'https://example.com/', 'Example')?.id, 'B')
  assert.equal(matchTarget(targets, 'https://missing.test/', 'Example')?.id, 'B')
  assert.equal(matchTarget([target({ id: 'only', url: 'https://only.test/' })], 'https://other.test/', '')?.id, 'only')
  assert.equal(matchTarget([target({ id: 'x', url: 'https://x.test/' }), target({ id: 'y', url: 'https://y.test/' })], 'https://z.test/', ''), undefined)
})

test('devtoolsUrl points at the debug port frontend with an encoded ws target', () => {
  const url = devtoolsUrl(9222, target({ id: 'ABC', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/ABC' }))
  assert.equal(url, 'http://127.0.0.1:9222/devtools/inspector.html?ws=127.0.0.1%3A9222%2Fdevtools%2Fpage%2FABC')
})
