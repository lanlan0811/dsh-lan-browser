import { spawn, type ChildProcess } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

/** Minimal CDP client used by the E2E acceptance run. */
class Cdp {
  private readonly ws: WebSocket
  private nextId = 0
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()

  private constructor(ws: WebSocket) {
    this.ws = ws
    ws.onmessage = event => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message?: string } }
      if (typeof message.id !== 'number') return
      const pending = this.pending.get(message.id)
      if (pending === undefined) return
      this.pending.delete(message.id)
      if (message.error !== undefined) pending.reject(new Error(message.error.message ?? 'cdp error'))
      else pending.resolve(message.result)
    }
  }

  static async connect(url: string): Promise<Cdp> {
    const ws = new WebSocket(url)
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => { resolve() }
      ws.onerror = () => { reject(new Error('websocket failed')) }
    })
    return new Cdp(ws)
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = ++this.nextId
    const promise = new Promise<unknown>((resolve, reject) => { this.pending.set(id, { resolve, reject }) })
    this.ws.send(JSON.stringify({ id, method, params }))
    return promise
  }

  close(): void {
    try { this.ws.close() } catch { /* ignore */ }
  }
}

const cdpUrl = process.env.DSH_CDP_URL ?? 'http://127.0.0.1:9222'
const fixturePort = Number(process.env.FIXTURE_PORT ?? 8899)
let fixture: ChildProcess | undefined

function fail(message: string): never {
  console.error(`E2E FAIL: ${message}`)
  process.exit(1)
}

const evaluate = async (cdp: Cdp, expression: string): Promise<unknown> => {
  const reply = (await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })) as {
    result?: { value?: unknown }
    exceptionDetails?: { exception?: { description?: string } }
  }
  if (reply.exceptionDetails !== undefined) throw new Error(reply.exceptionDetails.exception?.description ?? 'evaluate failed')
  return reply.result?.value
}

const main = async (): Promise<void> => {
  fixture = spawn(process.execPath, ['test/fixtures/server.mjs'], { stdio: 'ignore', env: { ...process.env, FIXTURE_PORT: String(fixturePort) } })
  await delay(500)

  const version = (await (await fetch(`${cdpUrl}/json/version`)).json()) as { Browser?: string }
  console.log(`connected to ${version.Browser ?? 'unknown browser'}`)
  const targets = (await (await fetch(`${cdpUrl}/json/list`)).json()) as Array<{ type: string; url: string; webSocketDebuggerUrl: string }>
  const page = targets.find(target => target.type === 'page' && target.url.startsWith('dsh-app://'))
  if (page === undefined) fail('no DSH page target; start DSH with --remote-debugging-port')

  const cdp = await Cdp.connect(page.webSocketDebuggerUrl)
  try {
    await cdp.send('Runtime.enable')
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const ready = await evaluate(cdp, 'typeof window.__DSH_LAN_BROWSER__')
      if (ready === 'object') break
      if (attempt === 59) fail('dsh-lan-browser client hook not present')
      await delay(500)
    }

    const url = `http://127.0.0.1:${String(fixturePort)}/page.html`
    await evaluate(cdp, `window.__DSH_LAN_BROWSER__.openTab('browser', { params: { url: ${JSON.stringify(url)} } })`)
    await delay(3000)

    const tabs = JSON.parse(String(await evaluate(cdp, 'JSON.stringify(window.__DSH_LAN_BROWSER__.tabs())'))) as Array<{
      tabId: string
      sessionId: string
      url: string
      title: string
    }>
    const tab = tabs.filter(candidate => candidate.url.includes(String(fixturePort))).pop()
    if (tab === undefined) fail('fixture tab did not open')

    const call = async (op: string, args: Record<string, unknown> = {}): Promise<unknown> => {
      const expression = `window.__DSH_LAN_BROWSER__.execute(${JSON.stringify(tab.sessionId)}, ${JSON.stringify(tab.tabId)}, ${JSON.stringify(op)}, ${JSON.stringify(args)})`
      return evaluate(cdp, expression)
    }

    const snapshot = (await call('snapshot', { mode: 'full' })) as { nodes?: Array<{ ref?: string; kind: string; name: string }> }
    if (!Array.isArray(snapshot.nodes) || snapshot.nodes.length === 0) fail('snapshot has no nodes')
    const button = snapshot.nodes.find(node => node.kind === 'button' && node.name.includes('Increase'))
    const input = snapshot.nodes.find(node => node.kind === 'textbox' && node.name.includes('Your name'))
    if (button?.ref === undefined) fail('Increase ref missing')

    await call('click', { ref: button.ref })
    const count = await call('evaluate', { code: 'return document.getElementById("count").textContent' })
    if (count !== '1') fail(`click did not increment (got ${String(count)})`)

    if (input?.ref !== undefined) {
      await call('type', { ref: input.ref, text: 'Ada' })
      const value = await call('evaluate', { code: 'return document.getElementById("name").value' })
      if (value !== 'Ada') fail(`type did not set the value (got ${String(value)})`)
    }

    const shot = (await call('screenshot')) as { dataUrl?: string }
    if (typeof shot.dataUrl !== 'string' || !shot.dataUrl.startsWith('data:image/png;base64,')) fail('screenshot missing')

    const consoleEntries = (await call('console')) as { entries?: Array<{ text?: string }> }
    if (!Array.isArray(consoleEntries.entries) || !consoleEntries.entries.some(entry => String(entry.text).includes('count 1'))) {
      fail('console ring did not capture the click log')
    }

    console.log('E2E PASS: snapshot, click, type, screenshot, console')
  } finally {
    cdp.close()
    fixture?.kill()
  }
}

void main().catch(error => {
  fixture?.kill()
  fail(error instanceof Error ? error.message : String(error))
})
