import type { BrowserBus } from './bus.ts'
import type { Config } from './index.ts'
import type { TabMeta } from './protocol.ts'
import type { HostContext, ToolDefinition, ToolRunContext } from './types.ts'
import { ToolError } from './errors.ts'
import { saveScreenshot } from './storage.ts'
import { appendAudit, digest } from './audit.ts'
import { isPrivateUrl } from './net.ts'
import { formatSnapshot, type SnapshotData } from './snapshot/format.ts'
import { captureFullPage, devtoolsUrl, listTargets, matchTarget, probeDebugPort, type CdpHub, type CdpSession } from './cdp.ts'

/** Register-time factory so the Host half stays a pure wiring layer. */
export function createTools(ctx: HostContext, bus: BrowserBus, config: Config, hub: CdpHub): ToolDefinition[] {
  const tools: ToolDefinition[] = [
    statusTool(bus, config),
    openTool(ctx, bus, config),
    tabsTool(bus),
    closeTool(bus),
    navigateTool(ctx, bus, config),
    screenshotTool(bus, config, hub),
    snapshotTool(bus),
    clickTool(bus),
    typeTool(bus),
    pressTool(bus),
    hoverTool(bus),
    scrollTool(bus),
    selectTool(bus),
    waitTool(bus),
    evaluateTool(ctx, bus, config),
    consoleTool(bus, config, hub),
    networkTool(bus, config, hub),
    pickTool(bus),
    storageTool(bus),
    devtoolsTool(bus, config),
    actTool(bus),
  ]
  return tools.map(tool => audited(tool, config))
}

function statusTool(bus: BrowserBus, config: Config): ToolDefinition {
  return {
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
      const cdp = await probeDebugPort(config.debugPort)
      let tabs: TabMeta[] = bus.tabs().filter(tab => tab.sessionId === sessionId)
      let connected = true
      try {
        tabs = tabsFrom(await bus.request(sessionId, 'tabs', {}, 3000, exec.signal))
      } catch {
        connected = false
      }
      return { mode: cdp ? 'cdp' : 'lite', devtoolsPort: config.debugPort, degraded: !cdp, connected, tabs: tabs.map(publicTab) }
    },
  }
}

function openTool(ctx: HostContext, bus: BrowserBus, config: Config): ToolDefinition {
  return {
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
      await guardPrivateUrl(ctx, config, exec, input.url, 'browser_open')
      const value = await bus.request(
        sessionId,
        'open',
        { url: input.url, ...(input.tabId === undefined ? {} : { tabId: input.tabId }) },
        55000,
        exec.signal,
      )
      return publicTab(tabFrom(value))
    },
  }
}

function tabsTool(bus: BrowserBus): ToolDefinition {
  return {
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
  }
}

function closeTool(bus: BrowserBus): ToolDefinition {
  return {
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
  }
}

function navigateTool(ctx: HostContext, bus: BrowserBus, config: Config): ToolDefinition {
  return {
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
        await guardPrivateUrl(ctx, config, exec, input.url, 'browser_navigate')
      }
      const value = await bus.request(sessionId, 'navigate', { ...input }, 55000, exec.signal)
      return publicTab(tabFrom(value))
    },
  }
}

function screenshotTool(bus: BrowserBus, config: Config, hub: CdpHub): ToolDefinition {
  return {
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
      if (input.fullPage === true) {
        const session = await findSession(hub, bus, sessionId, input.tabId)
        if (session === undefined) {
          throw new ToolError('CDP_UNAVAILABLE', 'full-page capture requires the debug port; start DSH with --remote-debugging-port')
        }
        const shot = await captureFullPage(session)
        const saved = await saveScreenshot(config, shot.dataUrl)
        return { path: saved.path, bytes: saved.bytes, width: shot.width, height: shot.height }
      }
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
  }
}

function snapshotTool(bus: BrowserBus): ToolDefinition {
  return {
    name: 'browser_snapshot',
    description:
      'Return a YAML tree of the page with refs (e1, e2, …) for interactive elements. Pass mode=full for headings and text blocks; refs are only valid until the next snapshot or navigation.',
    parameters: objectSchema({
      tabId: { type: 'string' },
      mode: { type: 'string', enum: ['interactive', 'full'] },
      maxNodes: { type: 'number' },
    }),
    output: out(objectSchema({
      tabId: { type: 'string' },
      snapshot: { type: 'string' },
      refs: { type: 'number' },
      truncated: { type: 'boolean' },
      url: { type: 'string' },
      title: { type: 'string' },
    }, ['tabId', 'snapshot', 'refs', 'truncated', 'url', 'title'])),
    timeoutMs: 20000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const value = await bus.request(sessionId, 'snapshot', { ...(args as Record<string, unknown>) }, 18000, exec.signal)
      const data = value as unknown as SnapshotData & { tabId?: unknown }
      if (!Array.isArray(data.nodes)) throw new ToolError('SNAPSHOT_FAILED', 'client returned no snapshot nodes')
      const normalized: SnapshotData = {
        snapshotId: typeof data.snapshotId === 'number' ? data.snapshotId : 0,
        nodes: data.nodes,
        truncated: data.truncated === true,
        title: typeof data.title === 'string' ? data.title : '',
        url: typeof data.url === 'string' ? data.url : '',
        scrollTop: typeof data.scrollTop === 'number' ? data.scrollTop : 0,
        scrollHeight: typeof data.scrollHeight === 'number' ? data.scrollHeight : 0,
        viewport: typeof data.viewport === 'object' && data.viewport !== null ? data.viewport : { width: 0, height: 0 },
      }
      return {
        tabId: typeof data.tabId === 'string' ? data.tabId : '',
        snapshot: formatSnapshot(normalized),
        refs: normalized.nodes.filter(node => node.ref !== undefined).length,
        truncated: normalized.truncated,
        url: normalized.url,
        title: normalized.title,
      }
    },
  }
}

function clickTool(bus: BrowserBus): ToolDefinition {
  return {
    name: 'browser_click',
    description: 'Click an element found in the latest snapshot, either by ref (recommended) or CSS selector.',
    parameters: objectSchema({
      tabId: { type: 'string' },
      ref: { type: 'string' },
      selector: { type: 'string' },
      button: { type: 'string', enum: ['left', 'right', 'middle'] },
      clickCount: { type: 'number' },
      mode: { type: 'string', enum: ['real', 'js'] },
    }),
    output: out(objectSchema({
      ok: { type: 'boolean' },
      mode: { type: 'string' },
      rect: { type: 'array', items: { type: 'number' } },
    }, ['ok', 'mode'])),
    timeoutMs: 20000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const value = (await bus.request(sessionId, 'click', { ...(args as Record<string, unknown>) }, 18000, exec.signal)) as Record<string, unknown>
      return { ok: value.ok === true, mode: typeof value.mode === 'string' ? value.mode : 'real', ...(Array.isArray(value.rect) ? { rect: value.rect } : {}) }
    },
  }
}

function typeTool(bus: BrowserBus): ToolDefinition {
  return {
    name: 'browser_type',
    description:
      'Type text into an input, textarea, contenteditable or the focused element. Uses real key events for printable ASCII and a native setter otherwise.',
    parameters: objectSchema({
      tabId: { type: 'string' },
      ref: { type: 'string' },
      selector: { type: 'string' },
      text: { type: 'string' },
      clear: { type: 'boolean' },
      submit: { type: 'boolean' },
      mode: { type: 'string', enum: ['auto', 'real', 'js'] },
    }, ['text']),
    output: out(objectSchema({ ok: { type: 'boolean' }, mode: { type: 'string' } }, ['ok', 'mode'])),
    timeoutMs: 40000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const value = (await bus.request(sessionId, 'type', { ...(args as Record<string, unknown>) }, 35000, exec.signal)) as Record<string, unknown>
      return { ok: value.ok === true, mode: typeof value.mode === 'string' ? value.mode : 'auto' }
    },
  }
}

function pressTool(bus: BrowserBus): ToolDefinition {
  return {
    name: 'browser_press',
    description: 'Press one key (Enter, Tab, Escape, Backspace, ArrowDown, …), optionally focusing a ref/selector first.',
    parameters: objectSchema({
      tabId: { type: 'string' },
      key: { type: 'string' },
      ref: { type: 'string' },
      selector: { type: 'string' },
    }, ['key']),
    output: out(objectSchema({ ok: { type: 'boolean' } }, ['ok'])),
    timeoutMs: 15000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      await bus.request(sessionId, 'press', { ...(args as Record<string, unknown>) }, 12000, exec.signal)
      return { ok: true }
    },
  }
}

function hoverTool(bus: BrowserBus): ToolDefinition {
  return {
    name: 'browser_hover',
    description: 'Move the pointer over an element by ref or selector.',
    parameters: objectSchema({ tabId: { type: 'string' }, ref: { type: 'string' }, selector: { type: 'string' } }),
    output: out(objectSchema({
      ok: { type: 'boolean' },
      rect: { type: 'array', items: { type: 'number' } },
    }, ['ok'])),
    timeoutMs: 15000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const value = (await bus.request(sessionId, 'hover', { ...(args as Record<string, unknown>) }, 12000, exec.signal)) as Record<string, unknown>
      return { ok: true, ...(Array.isArray(value.rect) ? { rect: value.rect } : {}) }
    },
  }
}

function scrollTool(bus: BrowserBus): ToolDefinition {
  return {
    name: 'browser_scroll',
    description: 'Scroll the page (deltaX/deltaY) or bring a ref/selector into view.',
    parameters: objectSchema({
      tabId: { type: 'string' },
      ref: { type: 'string' },
      selector: { type: 'string' },
      deltaX: { type: 'number' },
      deltaY: { type: 'number' },
    }),
    output: out(objectSchema({ ok: { type: 'boolean' } }, ['ok'])),
    timeoutMs: 15000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      await bus.request(sessionId, 'scroll', { ...(args as Record<string, unknown>) }, 12000, exec.signal)
      return { ok: true }
    },
  }
}

function selectTool(bus: BrowserBus): ToolDefinition {
  return {
    name: 'browser_select',
    description: 'Choose one or more option values on a <select> element by ref or selector.',
    parameters: objectSchema({
      tabId: { type: 'string' },
      ref: { type: 'string' },
      selector: { type: 'string' },
      values: { type: 'array', items: { type: 'string' } },
    }, ['values']),
    output: out(objectSchema({ ok: { type: 'boolean' } }, ['ok'])),
    timeoutMs: 15000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      await bus.request(sessionId, 'select', { ...(args as Record<string, unknown>) }, 12000, exec.signal)
      return { ok: true }
    },
  }
}

function waitTool(bus: BrowserBus): ToolDefinition {
  return {
    name: 'browser_wait',
    description: 'Wait for document load, a selector, or a short network-idle settle. Returns after the condition or throws TIMEOUT.',
    parameters: objectSchema({
      tabId: { type: 'string' },
      for: { type: 'string', enum: ['load', 'selector', 'networkIdle'] },
      selector: { type: 'string' },
      timeoutMs: { type: 'number' },
    }, ['for']),
    output: out(objectSchema({ ok: { type: 'boolean' }, waitedMs: { type: 'number' } }, ['ok', 'waitedMs'])),
    timeoutMs: 120000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const input = args as { timeoutMs?: number }
      const timeoutMs = typeof input.timeoutMs === 'number' ? Math.max(1000, Math.min(120000, input.timeoutMs)) : 15000
      const value = (await bus.request(sessionId, 'wait', { ...(args as Record<string, unknown>) }, timeoutMs + 3000, exec.signal)) as Record<string, unknown>
      return { ok: true, waitedMs: typeof value.waitedMs === 'number' ? value.waitedMs : 0 }
    },
  }
}

function evaluateTool(ctx: HostContext, bus: BrowserBus, config: Config): ToolDefinition {
  return {
    name: 'browser_evaluate',
    description:
      'Run JavaScript in the page. The code is an async function body: use `return` to return a JSON-serializable value. Disabled unless the plugin config enables it.',
    parameters: objectSchema({
      tabId: { type: 'string' },
      code: { type: 'string' },
    }, ['code']),
    output: out({
      type: 'object',
      properties: { result: {} },
      required: ['result'],
      additionalProperties: false,
    }),
    timeoutMs: 60000,
    async execute(args, exec) {
      if (config.evaluate !== 'enabled') {
        throw new ToolError('EVAL_DISABLED', 'enable `evaluate` in the dsh-lan-browser settings to use browser_evaluate')
      }
      const sessionId = sessionOf(exec)
      const input = args as { tabId?: string; code: string }
      await approval(ctx, config, exec, 'browser_evaluate', 'run JavaScript in the page')
      const value = await bus.request(sessionId, 'evaluate', { tabId: input.tabId, code: input.code }, 55000, exec.signal)
      return { result: value === undefined ? null : value }
    },
  }
}

function consoleTool(bus: BrowserBus, config: Config, hub: CdpHub): ToolDefinition {
  return {
    name: 'browser_console',
    description: 'Read console output. With the debug port, entries come from CDP (including early logs); otherwise from the in-page hook ring.',
    parameters: objectSchema({ tabId: { type: 'string' }, clear: { type: 'boolean' } }),
    output: out(objectSchema({
      entries: { type: 'array', items: { type: 'object', additionalProperties: true } },
    }, ['entries'])),
    timeoutMs: 15000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const input = args as { tabId?: string; clear?: boolean }
      const session = await findSession(hub, bus, sessionId, input.tabId)
      if (session !== undefined) {
        const entries = session.console.slice(-500)
        if (input.clear === true) session.clearConsole()
        return { entries }
      }
      const value = (await bus.request(sessionId, 'console', { ...(args as Record<string, unknown>) }, 12000, exec.signal)) as Record<string, unknown>
      return { entries: Array.isArray(value.entries) ? value.entries : [] }
    },
  }
}

function networkTool(bus: BrowserBus, config: Config, hub: CdpHub): ToolDefinition {
  return {
    name: 'browser_network',
    description: 'Read network activity. With the debug port, entries come from CDP (navigation and assets included); otherwise only fetch/XHR after the page hook installed.',
    parameters: objectSchema({ tabId: { type: 'string' }, clear: { type: 'boolean' } }),
    output: out(objectSchema({
      entries: { type: 'array', items: { type: 'object', additionalProperties: true } },
    }, ['entries'])),
    timeoutMs: 15000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const input = args as { tabId?: string; clear?: boolean }
      const session = await findSession(hub, bus, sessionId, input.tabId)
      if (session !== undefined) {
        const entries = session.network.slice(-500)
        if (input.clear === true) session.clearNetwork()
        return { entries }
      }
      const value = (await bus.request(sessionId, 'network', { ...(args as Record<string, unknown>) }, 12000, exec.signal)) as Record<string, unknown>
      return { entries: Array.isArray(value.entries) ? value.entries : [] }
    },
  }
}

function storageTool(bus: BrowserBus): ToolDefinition {
  return {
    name: 'browser_storage',
    description: 'Read or write cookies (non-HttpOnly), localStorage and sessionStorage for one tab.',
    parameters: objectSchema({
      tabId: { type: 'string' },
      area: { type: 'string', enum: ['cookie', 'local', 'session'] },
      action: { type: 'string', enum: ['list', 'get', 'set', 'clear'] },
      key: { type: 'string' },
      value: { type: 'string' },
    }, ['area', 'action']),
    output: out(objectSchema({
      entries: { type: 'array', items: { type: 'object', additionalProperties: true } },
      ok: { type: 'boolean' },
    })),
    timeoutMs: 15000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const value = (await bus.request(sessionId, 'storage', { ...(args as Record<string, unknown>) }, 12000, exec.signal)) as Record<string, unknown>
      return {
        ...(Array.isArray(value.entries) ? { entries: value.entries } : {}),
        ...(value.ok === true ? { ok: true } : {}),
      }
    },
  }
}

/** Generic dispatcher for scripted/PTC callers; gated operations stay behind their own tools. */
function actTool(bus: BrowserBus): ToolDefinition {
  const actions = ['navigate', 'snapshot', 'click', 'type', 'press', 'hover', 'scroll', 'select', 'wait', 'screenshot', 'console', 'network', 'storage', 'pick'] as const
  return {
    name: 'browser_act',
    description:
      'Generic dispatcher: run one page operation with a raw arguments object. Prefer the dedicated browser_* tools; evaluate/devtools are intentionally not dispatched here.',
    parameters: objectSchema({
      tabId: { type: 'string' },
      action: { type: 'string', enum: [...actions] },
      args: { type: 'object', additionalProperties: true },
    }, ['action']),
    output: out({
      type: 'object',
      properties: { ok: { type: 'boolean' }, result: {} },
      required: ['ok', 'result'],
      additionalProperties: false,
    }),
    timeoutMs: 120000,
    async execute(input, exec) {
      const sessionId = sessionOf(exec)
      const parsed = input as { tabId?: string; action?: string; args?: Record<string, unknown> }
      const action = parsed.action ?? ''
      if (!(actions as readonly string[]).includes(action)) throw new ToolError('INVALID_ARGS', `unsupported action ${action}`)
      const forwarded = { ...(parsed.args ?? {}), ...(parsed.tabId === undefined ? {} : { tabId: parsed.tabId }) }
      const result = await bus.request(sessionId, action as (typeof actions)[number], forwarded, 115000, exec.signal)
      return { ok: true, result: result === undefined ? null : result }
    },
  }
}

function devtoolsTool(bus: BrowserBus, config: Config): ToolDefinition {
  return {
    name: 'browser_devtools',
    description:
      'Open the Chrome DevTools frontend for one tab in the system browser. Requires DSH to be started with --remote-debugging-port; use action=status to check availability.',
    parameters: objectSchema({
      tabId: { type: 'string' },
      action: { type: 'string', enum: ['open', 'status'] },
    }),
    output: out(objectSchema({
      opened: { type: 'boolean' },
      available: { type: 'boolean' },
      port: { type: 'number' },
      url: { type: 'string' },
    }, ['opened', 'available', 'port'])),
    timeoutMs: 20000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const input = args as { tabId?: string; action?: string }
      const available = await probeDebugPort(config.debugPort)
      if (input.action === 'status') return { opened: false, available, port: config.debugPort }
      if (!available) {
        throw new ToolError(
          'CDP_UNAVAILABLE',
          `start DSH with "--remote-debugging-port=${String(config.debugPort)}" (fully quit first) and retry`,
        )
      }
      const tabs = tabsFrom(await bus.request(sessionId, 'tabs', {}, 4000, exec.signal))
      const tab = input.tabId === undefined ? tabs[tabs.length - 1] : tabs.find(candidate => candidate.tabId === input.tabId)
      if (tab === undefined) throw new ToolError('TAB_NOT_FOUND', 'open a browser tab first')
      const targets = await listTargets(config.debugPort)
      const target = matchTarget(targets, tab.url, tab.title)
      if (target === undefined) throw new ToolError('TARGET_NOT_FOUND', 'no debug target matches this tab yet; reload the page and retry')
      const url = devtoolsUrl(config.debugPort, target)
      await bus.request(sessionId, 'openExternal', { url }, 6000, exec.signal)
      return { opened: true, available: true, port: config.debugPort, url }
    },
  }
}

/** Table lookup of one tab in the session. */
function pickTab(bus: BrowserBus, sessionId: string, tabId?: unknown): TabMeta | undefined {
  const tabs = bus.tabs().filter(tab => tab.sessionId === sessionId)
  if (typeof tabId === 'string' && tabId !== '') return tabs.find(tab => tab.tabId === tabId)
  return tabs[tabs.length - 1]
}

/** Resolve a live CDP session for one tab, or undefined when the debug port is closed. */
async function findSession(hub: CdpHub, bus: BrowserBus, sessionId: string, tabId?: unknown): Promise<CdpSession | undefined> {
  if (!(await probeDebugPort(hub.debugPort))) return undefined
  const tab = pickTab(bus, sessionId, tabId)
  if (tab === undefined) return undefined
  const targets = await listTargets(hub.debugPort)
  const target = matchTarget(targets, tab.url, tab.title)
  if (target === undefined) return undefined
  try {
    return await hub.session(target)
  } catch {
    return undefined
  }
}

function pickTool(bus: BrowserBus): ToolDefinition {
  return {
    name: 'browser_pick',
    description: 'Enter element-pick mode: the user clicks an element in the page and its ref/selector is returned.',
    parameters: objectSchema({ tabId: { type: 'string' }, timeoutMs: { type: 'number' } }),
    output: out(objectSchema({
      picked: { type: 'boolean' },
      ref: { type: 'string' },
      selector: { type: 'string' },
      name: { type: 'string' },
    }, ['picked'])),
    timeoutMs: 120000,
    async execute(args, exec) {
      const sessionId = sessionOf(exec)
      const value = (await bus.request(sessionId, 'pick', { ...(args as Record<string, unknown>) }, 115000, exec.signal)) as
        | { ref?: string; selector?: string; name?: string }
        | null
      if (value === null || value === undefined) return { picked: false }
      return {
        picked: true,
        ...(typeof value.ref === 'string' && value.ref !== '' ? { ref: value.ref } : {}),
        ...(typeof value.selector === 'string' ? { selector: value.selector } : {}),
        ...(typeof value.name === 'string' ? { name: value.name } : {}),
      }
    },
  }
}

/** Model-facing text output from the canonical JSON value. */
function out(schema: Record<string, unknown>): ToolDefinition['output'] {
  return { schema, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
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
function sessionOf(exec: ToolRunContext): string {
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

/** Confirm or refuse access to loopback/private destinations. */
async function guardPrivateUrl(ctx: HostContext, config: Config, exec: ToolRunContext, url: string, tool: string): Promise<void> {
  if (!isPrivateUrl(url)) return
  if (!config.allowPrivateNetwork) {
    throw new ToolError('PRIVATE_NETWORK_BLOCKED', 'private network access is disabled in the plugin settings')
  }
  await approval(ctx, config, exec, tool, `open private network address ${new URL(url).host}`)
}

/** Ask the DSH approval service for a one-shot grant. */
async function approval(ctx: HostContext, config: Config, exec: ToolRunContext, tool: string, reason: string): Promise<void> {
  if (config.approval !== 'high-risk') return
  if (ctx.approval === undefined) {
    throw new ToolError('APPROVAL_UNAVAILABLE', 'this action requires approval but no approval service is mounted')
  }
  const outcome = await ctx.approval.request({
    agent: exec.agent,
    toolName: tool,
    ...(exec.callId === undefined ? {} : { callId: exec.callId }),
    reason,
    signal: exec.signal,
  })
  if (outcome !== 'allowed-once') throw new ToolError('APPROVAL_DENIED', `approval outcome: ${outcome}`)
}

/** Wrap a tool with JSONL audit rows. */
function audited(tool: ToolDefinition, config: Config): ToolDefinition {
  const run = tool.execute
  return {
    ...tool,
    async execute(args, exec) {
      const started = Date.now()
      let sessionId = ''
      try {
        sessionId = typeof exec.agent?.id === 'string' ? exec.agent.id : ''
      } catch {
        sessionId = ''
      }
      try {
        const value = await run(args, exec)
        await appendAudit(config, {
          ts: new Date().toISOString(),
          sessionId,
          tool: tool.name,
          ok: true,
          durationMs: Date.now() - started,
          argsDigest: digest(args),
        })
        return value
      } catch (error) {
        const code = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : undefined
        await appendAudit(config, {
          ts: new Date().toISOString(),
          sessionId,
          tool: tool.name,
          ok: false,
          ...(code === undefined ? {} : { code }),
          durationMs: Date.now() - started,
          argsDigest: digest(args),
        })
        throw error
      }
    },
  }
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

/** Public projection of one tab. */
function publicTab(tab: TabMeta): { tabId: string; url: string; title: string; loading: boolean } {
  return { tabId: tab.tabId, url: tab.url, title: tab.title, loading: tab.loading }
}
