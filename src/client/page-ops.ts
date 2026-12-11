import { PAGE_GLOBAL, PAGE_SCRIPT } from './page-script.ts'
import { ToolError } from '../errors.ts'

/** Guest surface needed by page operations. */
export interface Guest {
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>
  sendInputEvent?(event: Record<string, unknown>): void
}

/** One snapshot row produced by the guest. */
export interface SnapshotNode {
  ref?: string
  depth: number
  kind: string
  name: string
  rect?: number[]
  value?: string
  checked?: boolean
  disabled?: boolean
}

/** Snapshot payload returned by the guest. */
export interface PageSnapshot {
  snapshotId: number
  nodes: SnapshotNode[]
  truncated: boolean
  title: string
  url: string
  scrollTop: number
  scrollHeight: number
  viewport: number[]
  [key: string]: unknown
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms) })

/** Install (idempotently) and call one page helper. */
async function call(guest: Guest, expression: string): Promise<unknown> {
  await guest.executeJavaScript(PAGE_SCRIPT)
  return guest.executeJavaScript(expression)
}

/** Resolve a target descriptor from ref/selector arguments. */
function targetOf(args: Record<string, unknown>): { ref?: string; selector?: string } {
  const target: { ref?: string; selector?: string } = {}
  if (typeof args.ref === 'string' && args.ref !== '') target.ref = args.ref
  if (typeof args.selector === 'string' && args.selector !== '') target.selector = args.selector
  if (target.ref === undefined && target.selector === undefined) {
    throw new ToolError('INVALID_ARGS', 'pass a ref or selector')
  }
  return target
}

/** Read a point for the target, or throw the page-reported error. */
async function pointOf(guest: Guest, target: { ref?: string; selector?: string }): Promise<{ x: number; y: number; rect: number[] }> {
  const result = (await call(guest, `globalThis.${PAGE_GLOBAL}.pointOf(${JSON.stringify(target)})`)) as
    | { x: number; y: number; rect: number[]; error?: undefined }
    | { error: string }
  if ('error' in result && result.error !== undefined) {
    throw new ToolError('SNAPSHOT_STALE', `element is no longer available (${result.error})`)
  }
  return result
}

function requireInput(guest: Guest): (event: Record<string, unknown>) => void {
  if (typeof guest.sendInputEvent !== 'function') {
    throw new ToolError('UNSUPPORTED', 'the webview does not expose sendInputEvent')
  }
  return guest.sendInputEvent.bind(guest)
}

/** Build a fresh page snapshot. */
export async function snapshot(guest: Guest, args: Record<string, unknown>): Promise<PageSnapshot> {
  const options = {
    mode: args.mode === 'full' ? 'full' : 'interactive',
    maxNodes: typeof args.maxNodes === 'number' ? args.maxNodes : 800,
  }
  const value = await call(guest, `globalThis.${PAGE_GLOBAL}.snapshot(${JSON.stringify(options)})`)
  if (value === undefined || value === null) throw new ToolError('SNAPSHOT_FAILED', 'page helper returned no snapshot')
  return value as PageSnapshot
}

/** Click a target with real mouse events (or JS `.click()` when requested). */
export async function click(guest: Guest, args: Record<string, unknown>): Promise<{ ok: true; mode: string; rect?: number[] }> {
  const target = targetOf(args)
  if (args.mode === 'js') {
    const result = (await call(guest, `globalThis.${PAGE_GLOBAL}.clickJs(${JSON.stringify(target)})`)) as { error?: string }
    if (result.error !== undefined) throw new ToolError(result.error, 'element is no longer available')
    return { ok: true, mode: 'js' }
  }
  const point = await pointOf(guest, target)
  const send = requireInput(guest)
  const button = typeof args.button === 'string' ? args.button : 'left'
  const clickCount = typeof args.clickCount === 'number' ? args.clickCount : 1
  send({ type: 'mouseMove', x: point.x, y: point.y })
  send({ type: 'mouseDown', x: point.x, y: point.y, button, clickCount })
  send({ type: 'mouseUp', x: point.x, y: point.y, button, clickCount })
  return { ok: true, mode: 'real', rect: point.rect }
}

/** Move the pointer over a target without clicking. */
export async function hover(guest: Guest, args: Record<string, unknown>): Promise<{ ok: true; rect: number[] }> {
  const point = await pointOf(guest, targetOf(args))
  requireInput(guest)({ type: 'mouseMove', x: point.x, y: point.y })
  return { ok: true, rect: point.rect }
}

/** Type into a target: real key events for printable text, native setter otherwise. */
export async function type(guest: Guest, args: Record<string, unknown>): Promise<{ ok: true; mode: string }> {
  const target = targetOf(args)
  const text = typeof args.text === 'string' ? args.text : ''
  const mode = typeof args.mode === 'string' ? args.mode : 'auto'
  const ascii = /^[\x20-\x7E]*$/u.test(text)
  const canReal = typeof guest.sendInputEvent === 'function'
  const useReal = mode === 'real' || (mode === 'auto' && ascii && canReal)
  if (!useReal) {
    const result = (await call(
      guest,
      `globalThis.${PAGE_GLOBAL}.setValue(${JSON.stringify(target)}, ${JSON.stringify(text)}, ${String(args.clear !== false)})`,
    )) as { error?: string }
    if (result.error !== undefined) throw new ToolError(result.error, 'element is no longer available')
    return { ok: true, mode: 'js' }
  }
  if (args.clear !== false) {
    await call(guest, `globalThis.${PAGE_GLOBAL}.setValue(${JSON.stringify(target)}, ${JSON.stringify('')}, true)`)
  }
  const point = await pointOf(guest, target)
  const send = requireInput(guest)
  send({ type: 'mouseDown', x: point.x, y: point.y, button: 'left', clickCount: 1 })
  send({ type: 'mouseUp', x: point.x, y: point.y, button: 'left', clickCount: 1 })
  for (const char of text) {
    send({ type: 'char', keyCode: char })
  }
  if (args.submit === true) {
    send({ type: 'keyDown', keyCode: 'Enter' })
    send({ type: 'char', keyCode: '\r' })
    send({ type: 'keyUp', keyCode: 'Enter' })
  }
  return { ok: true, mode: 'real' }
}

/** Press one key, optionally focusing a target first. */
export async function press(guest: Guest, args: Record<string, unknown>): Promise<{ ok: true }> {
  const key = typeof args.key === 'string' ? args.key : ''
  if (key === '') throw new ToolError('INVALID_ARGS', 'key is required')
  if (args.ref !== undefined || args.selector !== undefined) {
    await call(guest, `globalThis.${PAGE_GLOBAL}.focusRef(${JSON.stringify(targetOf(args))})`)
  }
  const send = requireInput(guest)
  send({ type: 'keyDown', keyCode: key })
  if (key === 'Enter') send({ type: 'char', keyCode: '\r' })
  send({ type: 'keyUp', keyCode: key })
  return { ok: true }
}

/** Scroll the page or bring a target into view. */
export async function scroll(guest: Guest, args: Record<string, unknown>): Promise<{ ok: true }> {
  if (args.ref !== undefined || args.selector !== undefined) {
    await pointOf(guest, targetOf(args))
    return { ok: true }
  }
  const viewport = (await call(guest, '({ width: window.innerWidth, height: window.innerHeight })')) as { width: number; height: number }
  requireInput(guest)({
    type: 'mouseWheel',
    x: Math.round(viewport.width / 2),
    y: Math.round(viewport.height / 2),
    deltaX: typeof args.deltaX === 'number' ? args.deltaX : 0,
    deltaY: typeof args.deltaY === 'number' ? args.deltaY : 600,
  })
  return { ok: true }
}

/** Choose options on a `<select>`. */
export async function select(guest: Guest, args: Record<string, unknown>): Promise<{ ok: true }> {
  const target = targetOf(args)
  const values = Array.isArray(args.values) ? args.values.map(String) : []
  const result = (await call(guest, `globalThis.${PAGE_GLOBAL}.select(${JSON.stringify(target)}, ${JSON.stringify(values)})`)) as { error?: string }
  if (result.error !== undefined) throw new ToolError(result.error, 'select failed')
  return { ok: true }
}

/** Wait for a load state or selector. */
export async function wait(guest: Guest, args: Record<string, unknown>, timeoutMs: number): Promise<{ ok: true; waitedMs: number }> {
  const mode = typeof args.for === 'string' ? args.for : 'load'
  const started = Date.now()
  if (mode === 'selector') {
    const selector = typeof args.selector === 'string' ? args.selector : ''
    if (selector === '') throw new ToolError('INVALID_ARGS', 'selector is required for for=selector')
  }
  while (Date.now() - started < timeoutMs) {
    const ready = (await call(guest, `(() => {
      ${mode === 'selector'
        ? `try { return document.querySelector(${JSON.stringify(String(args.selector ?? ''))}) !== null } catch { return false }`
        : `return document.readyState === 'complete'`}
    })()`)) as boolean
    if (ready === true) {
      if (mode === 'networkIdle') await sleep(500)
      return { ok: true, waitedMs: Date.now() - started }
    }
    await sleep(150)
  }
  throw new ToolError('TIMEOUT', `wait for ${mode} exceeded ${String(timeoutMs)}ms`)
}

/** Evaluate an async function body in the guest. */
export async function evaluate(guest: Guest, code: string): Promise<unknown> {
  const wrapped = `(async () => {
    try {
      const value = await (async () => { ${code} })()
      return { ok: true, value: value === undefined ? null : value }
    } catch (error) {
      return { ok: false, error: String(error && error.stack || error) }
    }
  })()`
  const result = (await guest.executeJavaScript(wrapped, true)) as { ok: boolean; value?: unknown; error?: string }
  if (result.ok !== true) throw new ToolError('EVALUATION_FAILED', result.error ?? 'evaluation failed')
  return result.value
}

/** Read the buffered console ring. */
export async function consoleLog(guest: Guest, args: Record<string, unknown>): Promise<{ entries: unknown[] }> {
  const entries = (await call(guest, `globalThis.${PAGE_GLOBAL}.console()`)) as unknown[]
  if (args.clear === true) await call(guest, `globalThis.${PAGE_GLOBAL}.clearConsole()`)
  return { entries: Array.isArray(entries) ? entries : [] }
}

/** Read the buffered network ring. */
export async function networkLog(guest: Guest, args: Record<string, unknown>): Promise<{ entries: unknown[] }> {
  const entries = (await call(guest, `globalThis.${PAGE_GLOBAL}.network()`)) as unknown[]
  if (args.clear === true) await call(guest, `globalThis.${PAGE_GLOBAL}.clearNetwork()`)
  return { entries: Array.isArray(entries) ? entries : [] }
}

/** Enter element-pick mode and wait for the user or a timeout. */
export async function pick(guest: Guest, args: Record<string, unknown>): Promise<unknown> {
  const timeoutMs = typeof args.timeoutMs === 'number' ? args.timeoutMs : 60000
  return guest.executeJavaScript(`globalThis.${PAGE_GLOBAL}.pick(${JSON.stringify(timeoutMs)})`, true)
}

/** Read or write cookies/localStorage/sessionStorage. */
export async function storage(guest: Guest, args: Record<string, unknown>): Promise<{ entries?: unknown[]; ok?: boolean }> {
  const area = args.area === 'cookie' || args.area === 'session' ? args.area : 'local'
  const action = typeof args.action === 'string' ? args.action : 'list'
  const key = typeof args.key === 'string' ? args.key : ''
  const value = typeof args.value === 'string' ? args.value : ''
  const code = `(() => {
    const area = ${JSON.stringify(area)}
    const action = ${JSON.stringify(action)}
    const key = ${JSON.stringify(key)}
    const value = ${JSON.stringify(value)}
    if (area === 'cookie') {
      const read = () => document.cookie.split(';').map(part => part.trim()).filter(Boolean).map(part => {
        const index = part.indexOf('=')
        return { name: index < 0 ? part : part.slice(0, index), value: index < 0 ? '' : part.slice(index + 1) }
      })
      if (action === 'list') return { entries: read() }
      if (action === 'get') return { entries: read().filter(entry => entry.name === key) }
      if (action === 'set') { document.cookie = encodeURIComponent(key) + '=' + encodeURIComponent(value) + '; path=/'; return { ok: true } }
      for (const entry of read()) document.cookie = encodeURIComponent(entry.name) + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/'
      return { ok: true }
    }
    const store = area === 'session' ? window.sessionStorage : window.localStorage
    if (action === 'list') return { entries: Object.keys(store).map(name => ({ name, value: store.getItem(name) })) }
    if (action === 'get') return { entries: store.getItem(key) === null ? [] : [{ name: key, value: store.getItem(key) }] }
    if (action === 'set') { store.setItem(key, value); return { ok: true } }
    store.clear()
    return { ok: true }
  })()`
  return (await guest.executeJavaScript(code)) as { entries?: unknown[]; ok?: boolean }
}

/** Route one page operation by name. */
export async function runPageOp(guest: Guest, op: string, args: Record<string, unknown>, timeoutMs = 30000): Promise<unknown> {
  switch (op) {
    case 'snapshot': return snapshot(guest, args)
    case 'click': return click(guest, args)
    case 'hover': return hover(guest, args)
    case 'type': return type(guest, args)
    case 'press': return press(guest, args)
    case 'scroll': return scroll(guest, args)
    case 'select': return select(guest, args)
    case 'wait': return wait(guest, args, timeoutMs)
    case 'evaluate': return evaluate(guest, String(args.code ?? ''))
    case 'console': return consoleLog(guest, args)
    case 'network': return networkLog(guest, args)
    case 'pick': return pick(guest, args)
    case 'storage': return storage(guest, args)
    default: throw new ToolError('UNSUPPORTED', `unknown page operation ${op}`)
  }
}
