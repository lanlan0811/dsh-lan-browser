import assert from 'node:assert/strict'
import test from 'node:test'
import { isPrivateHost, isPrivateUrl } from '../../src/net.ts'

test('isPrivateHost recognises loopback, private and local names', () => {
  for (const host of ['localhost', 'app.localhost', 'printer.local', 'svc.internal', '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.1.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1']) {
    assert.equal(isPrivateHost(host), true, host)
  }
})

test('isPrivateHost leaves public hosts alone', () => {
  for (const host of ['example.com', '8.8.8.8', '172.32.0.1', '192.169.0.1', '2606:4700::1111', 'localhost.example.com.evil.test']) {
    assert.equal(isPrivateHost(host), false, host)
  }
})

test('isPrivateUrl parses absolute URLs', () => {
  assert.equal(isPrivateUrl('http://127.0.0.1:8899/page.html'), true)
  assert.equal(isPrivateUrl('https://example.com/'), false)
  assert.equal(isPrivateUrl('not a url'), false)
})
