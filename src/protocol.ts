/** Wire types shared by the Host bus and the Client executor. */

/** Operations a Client tab can execute. */
export type BrowserOp =
  | 'open'
  | 'tabs'
  | 'close'
  | 'navigate'
  | 'screenshot'
  | 'snapshot'
  | 'click'
  | 'type'
  | 'press'
  | 'hover'
  | 'scroll'
  | 'select'
  | 'wait'
  | 'evaluate'
  | 'console'
  | 'network'
  | 'pick'
  | 'storage'
  | 'openExternal'

/** One command delivered to the Client through the long-poll channel. */
export interface CommandEnvelope {
  id: string
  sessionId: string
  tabId?: string
  op: BrowserOp
  args: Record<string, unknown>
  /** Absolute epoch milliseconds after which the Client may drop the command. */
  deadline: number
}

/** Tab facts reported by the Client. */
export interface TabMeta {
  tabId: string
  sessionId: string
  url: string
  title: string
  loading: boolean
}

/** Long-poll response. */
export interface PollResult {
  commands: CommandEnvelope[]
  cancelled: string[]
  mode: 'lite' | 'cdp'
}

/** Client → Host result of one command. */
export interface ReportPayload {
  id: string
  ok: boolean
  value?: unknown
  error?: { code: string; message: string }
  meta?: { tabs?: TabMeta[] }
}
