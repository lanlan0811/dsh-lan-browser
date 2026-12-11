import type { BrowserBus } from './bus.ts'
import type { Config } from './index.ts'
import type { PollResult, ReportPayload } from './protocol.ts'
import { devtoolsUrl, listTargets, matchTarget, probeDebugPort } from './cdp.ts'

/** Exact descriptor key read by `remoteMethods()` in the Typert protocol. */
const REMOTE_METHOD_DESCRIPTOR = '@deepseek-ai/dsh-typert-protocol/remote-methods'

/** Result of a DevTools request from the Web UI. */
export interface DevtoolsReply {
  ok: boolean
  url?: string
  port?: number
  error?: string
}

/**
 * Build the SRC-discoverable Remote service. The Gateway reads `typertRemote`
 * off the live service and the marker off its class prototype, so this object
 * stays dependency-free and works without a code generator.
 */
export function createRemoteService(bus: BrowserBus, config: Config): object {
  const proto = {
    /** Hold one long-poll until the bus has a command, the caller aborts, or the hold elapses. */
    async poll(signal: AbortSignal): Promise<PollResult> {
      return bus.poll(signal)
    },
    /** Resolve one previously delivered command. */
    report(payload: ReportPayload): { ok: true } {
      return bus.report(payload)
    },
    /** Resolve the DevTools frontend URL for one tab by URL/title. */
    async devtools(payload: { url?: string; title?: string }): Promise<DevtoolsReply> {
      const port = config.debugPort
      if (!(await probeDebugPort(port))) return { ok: false, error: 'CDP_UNAVAILABLE' }
      const targets = await listTargets(port)
      const target = matchTarget(targets, typeof payload.url === 'string' ? payload.url : '', typeof payload.title === 'string' ? payload.title : '')
      if (target === undefined) return { ok: false, error: 'TARGET_NOT_FOUND' }
      return { ok: true, url: devtoolsUrl(port, target), port }
    },
    /** Diagnostic round trip: enqueue a `tabs` command and wait for the Client report. */
    async selfTest(): Promise<{ ok: boolean; value?: unknown; error?: string }> {
      try {
        const value = await bus.request('self-test', 'tabs', {}, 5000, new AbortController().signal)
        return { ok: true, value }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
  }

  Object.defineProperty(proto, REMOTE_METHOD_DESCRIPTOR, {
    configurable: true,
    value: Object.freeze({
      version: 1,
      methods: Object.freeze([
        { method: 'poll', invocation: { kind: 'direct' } },
        { method: 'report', invocation: { kind: 'direct' } },
        { method: 'devtools', invocation: { kind: 'direct' } },
        { method: 'selfTest', invocation: { kind: 'direct' } },
      ]),
    }),
  })

  const service = Object.create(proto) as Record<string, unknown>
  service.typertRemote = Object.freeze({
    service,
    serviceKey: 'lanBrowser',
    namespace: 'lanBrowser',
  })
  return service
}
