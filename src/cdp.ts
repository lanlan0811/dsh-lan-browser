import { ToolError } from './errors.ts'

/** One CDP target exposed by the debug port. */
export interface TargetInfo {
  id: string
  type: string
  title: string
  url: string
  webSocketDebuggerUrl: string
}

/** Debug-port availability probe with a short timeout. */
export async function probeDebugPort(port: number, timeoutMs = 800): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${String(port)}/json/version`, { signal: AbortSignal.timeout(timeoutMs) })
    return response.ok
  } catch {
    return false
  }
}

/** List debug targets, newest first as reported by Chromium. */
export async function listTargets(port: number): Promise<TargetInfo[]> {
  try {
    const response = await fetch(`http://127.0.0.1:${String(port)}/json/list`, { signal: AbortSignal.timeout(1500) })
    if (!response.ok) return []
    const parsed = (await response.json()) as unknown
    return Array.isArray(parsed) ? (parsed as TargetInfo[]) : []
  } catch {
    return []
  }
}

/** Pick the guest target for one tab by URL, then title. */
export function matchTarget(targets: TargetInfo[], url: string, title: string): TargetInfo | undefined {
  const guests = targets.filter(target => target.type === 'webview' || (target.type === 'page' && !target.url.startsWith('dsh-app://')))
  const byUrl = guests.find(target => url !== '' && target.url === url)
  if (byUrl !== undefined) return byUrl
  const byTitle = guests.find(target => title !== '' && target.title === title)
  if (byTitle !== undefined) return byTitle
  return guests.length === 1 ? guests[0] : undefined
}

/** DevTools frontend URL served by the debug port itself (same origin as the socket). */
export function devtoolsUrl(port: number, target: TargetInfo): string {
  const socket = new URL(target.webSocketDebuggerUrl)
  const ws = `${socket.host}${socket.pathname}`
  return `http://127.0.0.1:${String(port)}/devtools/inspector.html?ws=${encodeURIComponent(ws)}`
}

interface Pending {
  resolve(value: unknown): void
  reject(error: Error): void
}

/** Minimal CDP WebSocket client with event fan-out. */
export class CdpSession {
  private readonly ws: WebSocket
  private readonly pending = new Map<number, Pending>()
  private readonly listeners = new Map<string, Set<(params: unknown) => void>>()
  private nextId = 0
  private closed = false
  readonly network: Array<Record<string, unknown>> = []
  readonly console: Array<Record<string, unknown>> = []
  private requests = new Map<string, { method: string; url: string; started: number }>()

  private constructor(ws: WebSocket) {
    this.ws = ws
    ws.onmessage = event => { this.onMessage(event) }
    ws.onclose = () => { this.failAll(new Error('CDP connection closed')) }
    ws.onerror = () => { this.failAll(new Error('CDP connection failed')) }
  }

  /** Connect and enable the domains the plugin reads. */
  static async connect(wsUrl: string): Promise<CdpSession> {
    const ws = new WebSocket(wsUrl)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('CDP connect timeout')) }, 3000)
      ws.onopen = () => { clearTimeout(timer); resolve() }
      ws.onerror = () => { clearTimeout(timer); reject(new Error('CDP connect failed')) }
    })
    const session = new CdpSession(ws)
    await session.install()
    return session
  }

  /** Send one protocol command. */
  async send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (this.closed) throw new ToolError('CDP_UNAVAILABLE', 'debug session is closed')
    const id = ++this.nextId
    const promise = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
    })
    this.ws.send(JSON.stringify({ id, method, params }))
    return promise
  }

  /** Subscribe to one protocol event. */
  on(event: string, listener: (params: unknown) => void): () => void {
    let set = this.listeners.get(event)
    if (set === undefined) {
      set = new Set()
      this.listeners.set(event, set)
    }
    set.add(listener)
    return () => { set?.delete(listener) }
  }

  /** Clear buffered network rows. */
  clearNetwork(): void {
    this.network.length = 0
  }

  /** Clear buffered console rows. */
  clearConsole(): void {
    this.console.length = 0
  }

  /** Close the socket and reject in-flight commands. */
  close(): void {
    if (this.closed) return
    this.closed = true
    try { this.ws.close() } catch { /* already closed */ }
    this.failAll(new Error('CDP session closed'))
  }

  private async install(): Promise<void> {
    await this.send('Network.enable', {})
    await this.send('Runtime.enable', {})
    this.on('Network.requestWillBeSent', params => {
      const event = params as { requestId?: string; request?: { method?: string; url?: string }; timestamp?: number }
      if (typeof event.requestId !== 'string' || event.request === undefined) return
      if (this.requests.size > 400) this.requests.clear()
      this.requests.set(event.requestId, {
        method: String(event.request.method ?? 'GET').toUpperCase(),
        url: String(event.request.url ?? ''),
        started: Date.now(),
      })
    })
    this.on('Network.responseReceived', params => {
      const event = params as { requestId?: string; response?: { status?: number }; timestamp?: number }
      if (typeof event.requestId !== 'string') return
      const info = this.requests.get(event.requestId)
      if (info === undefined) return
      this.pushNetwork({
        method: info.method,
        url: info.url,
        status: Number(event.response?.status ?? 0),
        durationMs: Date.now() - info.started,
        ts: info.started,
      })
    })
    this.on('Network.loadingFailed', params => {
      const event = params as { requestId?: string; errorText?: string; blockedReason?: string }
      if (typeof event.requestId !== 'string') return
      const info = this.requests.get(event.requestId)
      if (info === undefined) return
      this.pushNetwork({
        method: info.method,
        url: info.url,
        status: 0,
        error: String(event.errorText ?? event.blockedReason ?? 'failed'),
        durationMs: Date.now() - info.started,
        ts: info.started,
      })
    })
    this.on('Runtime.consoleAPICalled', params => {
      const event = params as { type?: string; args?: Array<{ value?: unknown; description?: string }>; timestamp?: number }
      const text = (event.args ?? []).map(arg => typeof arg.value === 'string' ? arg.value : (arg.description ?? String(arg.value))).join(' ')
      this.pushConsole({ level: String(event.type ?? 'log'), text: text.slice(0, 4000), ts: Date.now() })
    })
    this.on('Runtime.exceptionThrown', params => {
      const event = params as { exceptionDetails?: { text?: string; exception?: { description?: string } } }
      const text = event.exceptionDetails?.exception?.description ?? event.exceptionDetails?.text ?? 'exception'
      this.pushConsole({ level: 'error', text: text.slice(0, 4000), ts: Date.now() })
    })
  }

  private pushNetwork(entry: Record<string, unknown>): void {
    this.network.push(entry)
    if (this.network.length > 500) this.network.splice(0, this.network.length - 500)
  }

  private pushConsole(entry: Record<string, unknown>): void {
    this.console.push(entry)
    if (this.console.length > 500) this.console.splice(0, this.console.length - 500)
  }

  private onMessage(event: MessageEvent): void {
    let message: { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message?: string } }
    try {
      message = JSON.parse(String(event.data)) as typeof message
    } catch {
      return
    }
    if (typeof message.id === 'number') {
      const pending = this.pending.get(message.id)
      if (pending === undefined) return
      this.pending.delete(message.id)
      if (message.error !== undefined) pending.reject(new ToolError('CDP_ERROR', message.error.message ?? 'CDP command failed'))
      else pending.resolve(message.result)
      return
    }
    if (typeof message.method === 'string') {
      for (const listener of this.listeners.get(message.method) ?? []) {
        try { listener(message.params) } catch { /* listener failures are isolated */ }
      }
    }
  }

  private failAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      pending.reject(error)
      this.pending.delete(id)
    }
  }
}

/** Capture the full scrollable page through the DevTools protocol. */
export async function captureFullPage(session: CdpSession): Promise<{ dataUrl: string; width: number; height: number }> {
  await session.send('Page.enable', {})
  const metrics = (await session.send('Page.getLayoutMetrics', {})) as {
    cssContentSize?: { width?: number; height?: number }
    contentSize?: { width?: number; height?: number }
  }
  const size = metrics.cssContentSize ?? metrics.contentSize
  const width = Math.max(1, Math.round(size?.width ?? 1280))
  const height = Math.max(1, Math.round(size?.height ?? 800))
  const shot = (await session.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: 1 },
  })) as { data?: string }
  if (typeof shot.data !== 'string') throw new ToolError('SCREENSHOT_INVALID', 'captureScreenshot returned no data')
  return { dataUrl: `data:image/png;base64,${shot.data}`, width, height }
}

/** Per-target session cache used by the network/console tools. */
export class CdpHub {  private readonly sessions = new Map<string, Promise<CdpSession>>()
  private readonly port: number

  constructor(port: number) {
    this.port = port
  }

  /** Get or create a session for one target. */
  session(target: TargetInfo): Promise<CdpSession> {
    const existing = this.sessions.get(target.id)
    if (existing !== undefined) return existing
    const created = CdpSession.connect(target.webSocketDebuggerUrl).catch(error => {
      this.sessions.delete(target.id)
      throw error
    })
    this.sessions.set(target.id, created)
    return created
  }

  /** Drop every cached session. */
  dispose(): void {
    for (const session of this.sessions.values()) {
      void session.then(value => { value.close() }, () => {})
    }
    this.sessions.clear()
  }

  /** Port used by this hub. */
  get debugPort(): number {
    return this.port
  }
}
