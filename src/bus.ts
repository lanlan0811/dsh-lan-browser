import { randomUUID } from 'node:crypto'
import { ToolError } from './errors.ts'
import type { CommandEnvelope, PollResult, ReportPayload, TabMeta } from './protocol.ts'

interface Pending {
  command: CommandEnvelope
  resolve(value: unknown): void
  reject(error: Error): void
  timer: NodeJS.Timeout
  cleanup(): void
}

/**
 * Single-window command bus. The Host enqueues commands; the Web UI long-polls,
 * executes them against the sidebar webview, and reports one result per command.
 */
export class BrowserBus {
  private readonly pending = new Map<string, Pending>()
  private readonly queue: CommandEnvelope[] = []
  private readonly wake: Array<() => void> = []
  private readonly cancelled = new Set<string>()
  private readonly tabIndex = new Map<string, TabMeta>()
  private readonly holdMs: number

  constructor(holdMs: number) {
    this.holdMs = holdMs
  }

  /** Current tab snapshot keyed by `${sessionId}#${tabId}`. */
  tabs(): TabMeta[] {
    return [...this.tabIndex.values()]
  }

  /** Enqueue one command and resolve with its reported value. */
  request(
    sessionId: string,
    op: CommandEnvelope['op'],
    args: Record<string, unknown>,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<unknown> {
    if (signal.aborted) return Promise.reject(new ToolError('CANCELLED', 'caller aborted'))
    const id = randomUUID()
    const command: CommandEnvelope = {
      id,
      sessionId,
      ...(args.tabId === undefined ? {} : { tabId: String(args.tabId) }),
      op,
      args,
      deadline: Date.now() + timeoutMs,
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new ToolError('TIMEOUT', `${op} did not finish within ${String(timeoutMs)}ms`))
      }, timeoutMs)

      const onAbort = (): void => {
        this.cancelled.add(id)
        this.pending.delete(id)
        clearTimeout(timer)
        reject(new ToolError('CANCELLED', `${op} was cancelled`))
      }
      signal.addEventListener('abort', onAbort, { once: true })

      const cleanup = (): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
      }

      this.pending.set(id, { command, resolve, reject, timer, cleanup })
      this.queue.push(command)
      this.notify()
    })
  }

  /** Hold one long-poll until work exists, the caller aborts, or the hold elapses. */
  async poll(signal: AbortSignal): Promise<PollResult> {
    if (this.queue.length === 0) {
      await new Promise<void>(resolve => {
        let settled = false
        const finish = (): void => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          signal.removeEventListener('abort', finish)
          const index = this.wake.indexOf(finish)
          if (index >= 0) this.wake.splice(index, 1)
          resolve()
        }
        const timer = setTimeout(finish, this.holdMs)
        signal.addEventListener('abort', finish, { once: true })
        this.wake.push(finish)
      })
    }
    signal.throwIfAborted()
    const commands = this.queue.splice(0, this.queue.length)
    const cancelled = [...this.cancelled]
    this.cancelled.clear()
    return { commands, cancelled, mode: 'lite' }
  }

  /** Resolve one in-flight command from a Client report. */
  report(payload: ReportPayload): { ok: true } {
    if (payload.meta?.tabs !== undefined) this.applyTabs(payload.meta.tabs)
    const pending = this.pending.get(payload.id)
    if (pending === undefined) return { ok: true }
    this.pending.delete(payload.id)
    pending.cleanup()
    if (payload.ok) pending.resolve(payload.value)
    else pending.reject(new ToolError(payload.error?.code ?? 'CLIENT_ERROR', payload.error?.message ?? 'client execution failed'))
    return { ok: true }
  }

  /** Drop every waiter; used when the plugin unloads. */
  dispose(): void {
    for (const [id, pending] of this.pending) {
      pending.cleanup()
      pending.reject(new ToolError('BUS_DISCONNECTED', 'browser bus disposed'))
      this.pending.delete(id)
    }
    this.queue.length = 0
    this.notify()
  }

  private applyTabs(tabs: TabMeta[]): void {
    const next = new Set<string>()
    for (const tab of tabs) {
      next.add(`${tab.sessionId}#${tab.tabId}`)
      this.tabIndex.set(`${tab.sessionId}#${tab.tabId}`, tab)
    }
    for (const key of [...this.tabIndex.keys()]) {
      if (!next.has(key)) this.tabIndex.delete(key)
    }
  }

  private notify(): void {
    const waiters = this.wake.splice(0, this.wake.length)
    for (const waiter of waiters) waiter()
  }
}
