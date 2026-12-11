/** Shared typing surface between the Host and the Client bundle. */

/** Minimal Cordis context surface used by the Host plugin. */
export interface HostContext {
  tools: {
    register(definition: ToolDefinition): () => void
  }
  effect?(effect: () => (() => void) | void, label?: string): () => void
  provide?(name: string, value: object): (() => void) | void
  reflect?: {
    provide?(name: string, value: object): (() => void) | void
  }
  approval?: {
    request(request: {
      agent?: unknown
      toolName: string
      callId?: string
      reason?: string
      signal?: AbortSignal
    }): Promise<string>
  }
  logger?: {
    info?(message: string): void
    warn?(message: string): void
    error?(message: string): void
  }
}

/** Canonical text content block returned by a tool renderer. */
export interface TextBlock {
  type: 'text'
  text: string
}

/** Execution facts the tool body may read. */
export interface ToolRunContext {
  agent?: { id?: string }
  signal: AbortSignal
  callId?: string
}

/** JSON-Schema tool definition accepted by `ctx.tools.register`. */
export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render(args: unknown, value: unknown): TextBlock[]
  }
  timeoutMs?: number
  execute(args: unknown, exec: ToolRunContext): Promise<unknown>
}

/** Tab facts a client body receives from the sidebar seat. */
export interface TabInfo {
  tab: {
    id: string
    navigation: { params?: { url?: string } }
    signal: AbortSignal
    actions: { openTab(kind: string, options?: unknown): void }
  }
}
