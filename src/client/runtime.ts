import type { CommandEnvelope, PollResult, ReportPayload, TabMeta } from '../protocol.ts'

/** One mounted browser tab that can execute page commands. */
export interface Executor {
  tabId: string
  sessionId: string
  /** Resolves once the guest is attached and the initial navigation settled. */
  ready: Promise<void>
  /** Whether attachment failed; commands then fail fast. */
  readonly failure: () => string | undefined
  execute(op: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown>
  meta(): TabMeta
}

/** Client services the runtime needs. */
export interface RuntimeContext {
  connection: {
    rpc: {
      call(channel: string, endpoint: string, payload: unknown, signal?: AbortSignal): Promise<unknown>
    }
  }
  sidebarRight: {
    openTabIn(sessionId: string, kind: string, options?: unknown): void
    closeIn(sessionId: string, tabId: string): void
  }
}

const keyOf = (sessionId: string, tabId: string): string => `${sessionId}#${tabId}`
const sleep = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms) })

/** Gateway unary replies wrap the method value as `{ ok, value }`. */
function unwrap<T>(reply: unknown): T | undefined {
  if (reply !== null && typeof reply === 'object' && 'value' in reply) return (reply as { value: T }).value
  return reply as T | undefined
}

/** Long-poll client: receives Host commands, routes them to tab executors, reports results. */
export class ClientRuntime {
  private ctx: RuntimeContext | undefined
  private readonly executors = new Map<string, Executor>()
  private readonly inflight = new Map<string, AbortController>()
  private readonly seen = new Map<string, number>()
  private stopPoll: AbortController | undefined
  private stopped = true

  /** Begin the single-window poll loop. */
  start(ctx: RuntimeContext): void {
    if (!this.stopped) return
    this.ctx = ctx
    this.stopped = false
    this.stopPoll = new AbortController()
    void this.loop(this.stopPoll.signal)
  }

  /** Stop polling, abort in-flight commands and forget every executor. */
  stop(): void {
    this.stopped = true
    this.stopPoll?.abort()
    this.stopPoll = undefined
    for (const controller of this.inflight.values()) controller.abort()
    this.inflight.clear()
    this.executors.clear()
  }

  /** Register one mounted tab and return its disposer. */
  register(executor: Executor): () => void {
    const key = keyOf(executor.sessionId, executor.tabId)
    this.executors.set(key, executor)
    void executor.ready.catch(() => {})
    return () => {
      if (this.executors.get(key) === executor) this.executors.delete(key)
    }
  }

  /** Tabs currently mounted in this window. */
  snapshotTabs(): TabMeta[] {
    return [...this.executors.values()].map(executor => executor.meta())
  }

  /** Most recently registered tab in this window. */
  activeTab(): Executor | undefined {
    let found: Executor | undefined
    for (const executor of this.executors.values()) found = executor
    return found
  }

  /** Ask the Host for the DevTools frontend URL of one tab. */
  async requestDevtools(url: string, title: string): Promise<{ ok: boolean; url?: string; error?: string; command?: string; port?: number }> {
    const reply = unwrap<{ ok?: boolean; url?: string; error?: string; command?: string; port?: number }>(
      await this.ctx?.connection.rpc.call('/api', 'lanBrowser/devtools', { args: { payload: { url, title } } }),
    )
    return {
      ok: reply?.ok === true,
      ...(typeof reply?.url === 'string' ? { url: reply.url } : {}),
      ...(typeof reply?.error === 'string' ? { error: reply.error } : {}),
      ...(typeof reply?.command === 'string' ? { command: reply.command } : {}),
      ...(typeof reply?.port === 'number' ? { port: reply.port } : {}),
    }
  }

  /** Ask the Host to relaunch DSH with the debug port. */
  async restartDebug(): Promise<{ ok: boolean; error?: string }> {
    try {
      const reply = unwrap<{ ok: boolean; error?: string }>(await this.ctx?.connection.rpc.call('/api', 'lanBrowser/restartDebug', { args: {} }))
      return reply ?? { ok: false, error: 'EMPTY_REPLY' }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // The client bundle hot-reloads, the Host half does not: an endpoint that
      // this client knows but the running Host never registered means the app
      // must be restarted once to load the new Host code.
      if (/no active Remote method|Unknown method|not found|endpoint|transport failure|HTTP 404/i.test(message)) return { ok: false, error: 'HOST_OUTDATED' }
      return { ok: false, error: message }
    }
  }

  /** Diagnostic: exercise the Host command bus end to end. */
  async selfTest(): Promise<{ ok: boolean; value?: unknown; error?: string }> {
    return (
      unwrap<{ ok: boolean; value?: unknown; error?: string }>(
        await this.ctx?.connection.rpc.call('/api', 'lanBrowser/selfTest', { args: {} }),
      ) ?? { ok: false, error: 'EMPTY_REPLY' }
    )
  }

  /** Resolve one tab, defaulting to the most recently registered tab of the session. */
  find(sessionId: string, tabId?: unknown): Executor | undefined {
    if (typeof tabId === 'string' && tabId !== '') return this.executors.get(keyOf(sessionId, tabId))
    let found: Executor | undefined
    for (const executor of this.executors.values()) {
      if (executor.sessionId === sessionId) found = executor
    }
    return found
  }

  /** Test-harness entry: run one page operation against a mounted tab. */
  async debugExecute(sessionId: string, tabId: string | undefined, op: string, args: Record<string, unknown>): Promise<unknown> {
    const executor = this.find(sessionId, tabId)
    if (executor === undefined) throw Object.assign(new Error('tab not mounted'), { code: 'TAB_NOT_MOUNTED' })
    await executor.ready
    return executor.execute(op, args, new AbortController().signal)
  }

  private async loop(signal: AbortSignal): Promise<void> {
    while (!this.stopped && !signal.aborted) {
      try {
        const result = unwrap<PollResult>(
          await this.ctx?.connection.rpc.call('/api', 'lanBrowser/poll', { args: {} }, signal),
        )
        if (result === undefined) {
          await sleep(500)
          continue
        }
        for (const id of result.cancelled) this.inflight.get(id)?.abort()
        for (const command of result.commands) void this.run(command)
      } catch {
        if (this.stopped || signal.aborted) return
        await sleep(800)
      }
    }
  }

  private async run(command: CommandEnvelope): Promise<void> {
    const now = Date.now()
    for (const [id, at] of this.seen) {
      if (now - at > 5 * 60_000) this.seen.delete(id)
    }
    if (this.seen.has(command.id)) return
    this.seen.set(command.id, now)

    const controller = new AbortController()
    this.inflight.set(command.id, controller)
    try {
      const value = await this.execute(command, controller.signal)
      await this.report({ id: command.id, ok: true, value, meta: { tabs: this.snapshotTabs() } })
    } catch (error) {
      const code = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'CLIENT_ERROR'
      const message = error instanceof Error ? error.message : String(error)
      await this.report({ id: command.id, ok: false, error: { code, message }, meta: { tabs: this.snapshotTabs() } })
    } finally {
      this.inflight.delete(command.id)
    }
  }

  private async execute(command: CommandEnvelope, signal: AbortSignal): Promise<unknown> {
    switch (command.op) {
      case 'tabs':
        return { tabs: this.snapshotTabs() }
      case 'open':
        return this.open(command, signal)
      case 'close':
        return this.close(command, signal)
      case 'openExternal': {
        const url = typeof command.args.url === 'string' ? command.args.url : ''
        if (url === '') throw Object.assign(new Error('missing url'), { code: 'INVALID_ARGS' })
        window.open(url, '_blank', 'noopener')
        return { ok: true }
      }
      case 'navigate':
      case 'screenshot':
      case 'snapshot':
      case 'click':
      case 'type':
      case 'press':
      case 'hover':
      case 'scroll':
      case 'select':
      case 'wait':
      case 'evaluate':
      case 'console':
      case 'network':
      case 'pick':
      case 'storage':
        return this.page(command, signal)
      default:
        throw Object.assign(new Error(`unsupported operation ${String(command.op)}`), { code: 'UNSUPPORTED' })
    }
  }

  private async open(command: CommandEnvelope, signal: AbortSignal): Promise<TabMeta> {
    const url = typeof command.args.url === 'string' ? command.args.url : ''
    if (url === '') throw Object.assign(new Error('missing url'), { code: 'INVALID_ARGS' })
    if (typeof command.args.tabId === 'string' && command.args.tabId !== '') {
      const executor = this.find(command.sessionId, command.args.tabId)
      if (executor === undefined) throw Object.assign(new Error('tab not found'), { code: 'TAB_NOT_FOUND' })
      await executor.ready
      return (await executor.execute('navigate', { action: 'goto', url }, signal)) as TabMeta
    }
    const before = new Set(this.executors.keys())
    this.ctx?.sidebarRight.openTabIn(command.sessionId, 'browser', { params: { url }, revealIfOpened: true })
    const executor = await this.waitForExecutor(command.sessionId, before, signal)
    await executor.ready
    const failure = executor.failure()
    if (failure !== undefined) throw Object.assign(new Error(failure), { code: 'GUEST_ATTACH_REJECTED' })
    return executor.meta()
  }

  private async waitForExecutor(sessionId: string, before: Set<string>, signal: AbortSignal): Promise<Executor> {
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      signal.throwIfAborted()
      for (const [key, executor] of this.executors) {
        if (executor.sessionId === sessionId && !before.has(key)) return executor
      }
      await sleep(50)
    }
    throw Object.assign(new Error('the sidebar did not mount a browser tab for this session'), { code: 'TAB_NOT_MOUNTED' })
  }

  private async close(command: CommandEnvelope, signal: AbortSignal): Promise<{ closed: boolean }> {
    const tabId = typeof command.args.tabId === 'string' ? command.args.tabId : ''
    if (tabId === '') throw Object.assign(new Error('missing tabId'), { code: 'INVALID_ARGS' })
    this.ctx?.sidebarRight.closeIn(command.sessionId, tabId)
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      signal.throwIfAborted()
      if (!this.executors.has(keyOf(command.sessionId, tabId))) return { closed: true }
      await sleep(50)
    }
    return { closed: true }
  }

  private async page(command: CommandEnvelope, signal: AbortSignal): Promise<unknown> {
    const executor = this.find(command.sessionId, command.args.tabId)
    if (executor === undefined) {
      throw Object.assign(new Error('no mounted browser tab for this session; call browser_open first'), { code: 'TAB_NOT_MOUNTED' })
    }
    await executor.ready
    const failure = executor.failure()
    if (failure !== undefined) throw Object.assign(new Error(failure), { code: 'GUEST_ATTACH_REJECTED' })
    return executor.execute(command.op, command.args, signal)
  }

  private async report(payload: ReportPayload): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await this.ctx?.connection.rpc.call('/api', 'lanBrowser/report', { args: { payload } })
        return
      } catch {
        await sleep(1000 * 2 ** attempt)
      }
    }
  }
}

/** One runtime per window; the plugin apply owns its lifetime. */
export const runtime = new ClientRuntime()
