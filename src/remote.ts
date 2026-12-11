import type { BrowserBus } from './bus.ts'
import type { PollResult, ReportPayload } from './protocol.ts'

/** Exact descriptor key read by `remoteMethods()` in the Typert protocol. */
const REMOTE_METHOD_DESCRIPTOR = '@deepseek-ai/dsh-typert-protocol/remote-methods'

/**
 * Build the SRC-discoverable Remote service. The Gateway reads `typertRemote`
 * off the live service and the marker off its class prototype, so this object
 * stays dependency-free and works without a code generator.
 */
export function createRemoteService(bus: BrowserBus): object {
  const proto = {
    /** Hold one long-poll until the bus has a command, the caller aborts, or the hold elapses. */
    async poll(signal: AbortSignal): Promise<PollResult> {
      return bus.poll(signal)
    },
    /** Resolve one previously delivered command. */
    report(payload: ReportPayload): { ok: true } {
      return bus.report(payload)
    },
  }

  Object.defineProperty(proto, REMOTE_METHOD_DESCRIPTOR, {
    configurable: true,
    value: Object.freeze({
      version: 1,
      methods: Object.freeze([
        { method: 'poll', invocation: { kind: 'direct' } },
        { method: 'report', invocation: { kind: 'direct' } },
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
