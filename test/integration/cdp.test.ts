import assert from 'node:assert/strict'
import test from 'node:test'
import { CdpSession, captureFullPage, devtoolsUrl, listTargets, probeDebugPort, type TargetInfo } from '../../src/cdp.ts'

const port = Number(process.env.DSH_DEBUG_PORT ?? 9222)
const available = await probeDebugPort(port)
const skip = available ? false : 'debug port is not running'

const guests = async (): Promise<TargetInfo[]> => (await listTargets(port)).filter(target => target.type === 'webview')

test('debug port exposes targets and a DevTools URL', { skip }, async () => {
  const targets = await listTargets(port)
  assert.ok(targets.length > 0, 'no CDP targets')
  const guest = targets.find(target => target.type === 'webview') ?? targets.find(target => target.type === 'page')
  assert.ok(guest, 'no guest target')
  assert.match(devtoolsUrl(port, guest), /^http:\/\/127\.0\.0\.1:\d+\/devtools\/inspector\.html\?ws=/)
})

test('CDP session evaluates, buffers console/network and captures a full page', { skip }, async () => {
  const targets = await guests()
  if (targets.length === 0) return
  const session = await CdpSession.connect(targets[0]!.webSocketDebuggerUrl)
  try {
    const evaluated = (await session.send('Runtime.evaluate', { expression: '1 + 1', returnByValue: true })) as {
      result?: { value?: unknown }
    }
    assert.equal(evaluated.result?.value, 2)

    await session.send('Runtime.evaluate', { expression: 'console.log("cdp-test-marker")', returnByValue: true })
    await new Promise(resolve => { setTimeout(resolve, 300) })
    assert.ok(session.console.some(entry => String(entry.text).includes('cdp-test-marker')), 'console marker missing')

    await session.send('Runtime.evaluate', {
      expression: "void fetch('http://127.0.0.1:8899/api/data').catch(() => {})",
      returnByValue: true,
    })
    await new Promise(resolve => { setTimeout(resolve, 500) })
    assert.ok(session.network.length > 0, 'network ring is empty')

    const shot = await captureFullPage(session)
    assert.match(shot.dataUrl, /^data:image\/png;base64,/)
    assert.ok(shot.width > 0 && shot.height > 0)
  } finally {
    session.close()
  }
})
