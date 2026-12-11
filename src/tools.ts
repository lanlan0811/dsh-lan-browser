import type { BrowserBus } from './bus.ts'
import type { Config } from './index.ts'
import type { TabMeta } from './protocol.ts'
import type { ToolDefinition } from './types.ts'
import { ToolError } from './errors.ts'
import { saveScreenshot } from './storage.ts'

/** Register-time factory so the Host half stays a pure wiring layer. */
export function createTools(bus: BrowserBus, config: Config): ToolDefinition[] {
  return [
    {
      name: 'browser_status',
      description:
        'Report the lan-browser runtime: transport mode (cdp when the debug port is reachable, otherwise lite), configured debug port, connection state, and open tabs addressed by tabId.',
      parameters: objectSchema({}),
      output: out(objectSchema({
        mode: { type: 'string' },
        devtoolsPort: { type: 'number' },
        degraded: { type: 'boolean' },
        connected: { type: 'boolean' },
        tabs: { type: 'array', items: tabSchema() },
      }, ['mode', 'devtoolsPort', 'degraded', 'connected', 'tabs'])),
      timeoutMs: 5000,
      async execute(_args, exec) {
        const sessionId = sessionOf(exec)
        let tabs: TabMeta[] = bus.tabs().filter(tab => tab.sessionId === sessionId)
        let connected = true
        try {
          tabs = tabsFrom(await bus.request(sessionId, 'tabs', {}, 3000, exec.signal))
        } catch {
          connected = false
        }
        return {
          mode: 'lite',
          devtoolsPort: config.debugPort,
          degraded: true,
          connected,
          tabs: tabs.map(publicTab),
        }
      },
    },
    {
      name: 'browser_open',
      description:
        'Open a URL in the DSH sidebar browser (or navigate an existing tab by tabId). Returns the tabId plus the final URL, title and loading state. Only http(s) URLs are accepted.',
      parameters: objectSchema({
        url: { type: 'string', description: 'Absolute http(s) URL to open' },
        tabId: { type: 'string', description: 'Existing tab to navigate instead of opening a new one' },
      }, ['url']),
      output: out(tabSchema()),
      timeoutMs: 60000,
      async execute(args, exec) {
        const sessionId = sessionOf(exec)
        const input = args as { url: string; tabId?: string }
        assertHttpUrl(input.url)
        const value = await bus.request(
          sessionId,
          'open',
          { url: input.url, ...(input.tabId === undefined ? {} : { tabId: input.tabId }) },
          55000,
          exec.signal,
        )
        return publicTab(tabFrom(value))
      },
    },
    {
      name: 'browser_tabs',
      description: 'List the browser tabs of this session with tabId, URL, title and loading state.',
      parameters: objectSchema({}),
      output: out(objectSchema({ tabs: { type: 'array', items: tabSchema() } }, ['tabs'])),
      timeoutMs: 10000,
      async execute(_args, exec) {
        const sessionId = sessionOf(exec)
        const value = await bus.request(sessionId, 'tabs', {}, 8000, exec.signal)
        return { tabs: tabsFrom(value).map(publicTab) }
      },
    },
    {
      name: 'browser_close',
      description: 'Close one browser tab by tabId.',
      parameters: objectSchema({ tabId: { type: 'string' } }, ['tabId']),
      output: out(objectSchema({ closed: { type: 'boolean' } }, ['closed'])),
      timeoutMs: 15000,
      async execute(args, exec) {
        const sessionId = sessionOf(exec)
        const input = args as { tabId: string }
        await bus.request(sessionId, 'close', { tabId: input.tabId }, 12000, exec.signal)
        return { closed: true }
      },
    },
    {
      name: 'browser_navigate',
      description: 'Navigate a tab: goto a URL, go back, go forward, reload, or stop loading.',
      parameters: objectSchema({
        tabId: { type: 'string', description: 'Target tab; defaults to the most recent tab of this session' },
        action: { type: 'string', enum: ['goto', 'back', 'forward', 'reload', 'stop'] },
        url: { type: 'string', description: 'Required for action=goto' },
      }, ['action']),
      output: out(tabSchema()),
      timeoutMs: 60000,
      async execute(args, exec) {
        const sessionId = sessionOf(exec)
        const input = args as { tabId?: string; action: string; url?: string }
        if (input.action === 'goto') {
          if (input.url === undefined) throw new ToolError('INVALID_ARGS', 'action=goto requires url')
          assertHttpUrl(input.url)
        }
        const value = await bus.request(sessionId, 'navigate', { ...input }, 55000, exec.signal)
        return publicTab(tabFrom(value))
      },
    },
    {
      name: 'browser_screenshot',
      description:
        'Capture the current viewport and write it to disk. Returns the absolute file path and image size. Full-page capture requires debug mode.',
      parameters: objectSchema({
        tabId: { type: 'string' },
        fullPage: { type: 'boolean', description: 'Capture beyond the viewport (requires debug mode)' },
      }),
      output: out(objectSchema({
        path: { type: 'string' },
        bytes: { type: 'number' },
        width: { type: 'number' },
        height: { type: 'number' },
      }, ['path', 'bytes', 'width', 'height'])),
      timeoutMs: 60000,
      async execute(args, exec) {
        const sessionId = sessionOf(exec)
        const input = args as { tabId?: string; fullPage?: boolean }
        const value = await bus.request(sessionId, 'screenshot', { ...input }, 55000, exec.signal)
        const image = value as { dataUrl?: unknown; width?: unknown; height?: unknown }
        if (typeof image.dataUrl !== 'string') throw new ToolError('SCREENSHOT_INVALID', 'client did not return an image')
        const saved = await saveScreenshot(config, image.dataUrl)
        return {
          path: saved.path,
          bytes: saved.bytes,
          width: typeof image.width === 'number' ? image.width : 0,
          height: typeof image.height === 'number' ? image.height : 0,
        }
      },
    },
  ]
}

/** Model-facing text output from the canonical JSON value. */
function out(schema: Record<string, unknown>): ToolDefinition['output'] {
  return {
    schema,
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
  }
}

/** Root JSON-Schema object for tool parameters. */
function objectSchema(properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> {
  return { type: 'object', properties, required, additionalProperties: false }
}

/** Public tab JSON schema. */
function tabSchema(): Record<string, unknown> {
  return objectSchema({
    tabId: { type: 'string' },
    url: { type: 'string' },
    title: { type: 'string' },
    loading: { type: 'boolean' },
  }, ['tabId', 'url', 'title'])
}

/** Session id of the calling agent. */
function sessionOf(exec: { agent?: { id?: string } }): string {
  const id = exec.agent?.id
  if (typeof id !== 'string' || id === '') throw new ToolError('NO_SESSION', 'browser tools require an active agent session')
  return id
}

/** Only http(s) is reachable through the managed webview. */
function assertHttpUrl(value: string): void {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new ToolError('INVALID_URL', `not an absolute URL: ${value}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ToolError('INVALID_URL', `only http(s) URLs are supported, got ${parsed.protocol}`)
  }
}

/** Public projection of one tab. */
function publicTab(tab: TabMeta): { tabId: string; url: string; title: string; loading: boolean } {
  return { tabId: tab.tabId, url: tab.url, title: tab.title, loading: tab.loading }
}

/** Read tabs out of a Client value. */
function tabsFrom(value: unknown): TabMeta[] {
  const tabs = (value as { tabs?: unknown })?.tabs
  return Array.isArray(tabs) ? (tabs as TabMeta[]) : []
}

/** Read one tab out of a Client value. */
function tabFrom(value: unknown): TabMeta {
  const tab = value as Partial<TabMeta> | undefined
  if (tab === undefined || typeof tab.tabId !== 'string') throw new ToolError('CLIENT_ERROR', 'client did not return a tab')
  return {
    tabId: tab.tabId,
    sessionId: typeof tab.sessionId === 'string' ? tab.sessionId : '',
    url: typeof tab.url === 'string' ? tab.url : '',
    title: typeof tab.title === 'string' ? tab.title : '',
    loading: tab.loading === true,
  }
}
