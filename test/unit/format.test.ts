import assert from 'node:assert/strict'
import test from 'node:test'
import { formatSnapshot } from '../../src/snapshot/format.ts'

test('formatSnapshot renders metadata, refs and flags', () => {
  const yaml = formatSnapshot({
    snapshotId: 1,
    truncated: true,
    title: 'Fixture',
    url: 'http://127.0.0.1:8899/page.html',
    scrollTop: 0,
    scrollHeight: 1200,
    viewport: { width: 800, height: 600 },
    nodes: [
      { depth: 0, kind: 'heading', name: 'Fixture' },
      { ref: 'e1', depth: 1, kind: 'button', name: 'Increase', rect: [8, 133, 67, 21] },
      { ref: 'e2', depth: 1, kind: 'textbox', name: 'Name', value: 'Ada' },
      { ref: 'e3', depth: 1, kind: 'checkbox', name: 'Agree', checked: true, disabled: true },
    ],
  })
  assert.match(yaml, /^# url: http:\/\/127\.0\.0\.1:8899\/page\.html/m)
  assert.match(yaml, /^# title: Fixture/m)
  assert.match(yaml, /^# scroll: 0\/1200 viewport 800x600/m)
  assert.match(yaml, /^- heading "Fixture"$/m)
  assert.match(yaml, /^  - button \[e1\] "Increase" @8,133,67,21$/m)
  assert.match(yaml, /value="Ada"/)
  assert.match(yaml, /checked disabled/)
  assert.match(yaml, /^# truncated: node budget reached$/m)
})

test('formatSnapshot clamps deep indentation', () => {
  const yaml = formatSnapshot({
    snapshotId: 1,
    truncated: false,
    title: '',
    url: 'https://example.com',
    scrollTop: 0,
    scrollHeight: 0,
    viewport: { width: 1, height: 1 },
    nodes: [{ depth: 40, kind: 'text', name: 'deep' }],
  })
  assert.match(yaml, /^ {28}- text "deep"$/m)
})
