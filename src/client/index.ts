import { LanBrowserBody, LanBrowserTitle } from './body.tsx'
import { openDevtoolsFor } from './devtools.ts'
import { BrowserGlyph } from './icon.tsx'
import { runtime, type RuntimeContext } from './runtime.ts'
import { injectStyles } from './styles.ts'
import { resolveWorkspaceKey, type WorkspaceListSource } from './workspace.ts'

/** Stable identity of this implementation; the sidebar seat dispatches body/title slots by it. */
export const LAN_BROWSER_ID = 'dsh-lan-browser'

/** Minimal structural surface of the client Cordis context. */
export interface ClientContext {
  effect(effect: () => (() => void) | void, label?: string): () => void
  inject(dependencies: string[], callback: (scope: ClientScope) => void): void
  slots: {
    inject(name: string, register: () => () => void): () => void
    register(definition: Record<string, unknown>, component: unknown): () => void
  }
  sidebarRightTabs: {
    register(definition: Record<string, unknown>): () => void
  }
  sidebarRight: {
    openTab(kind: string, options?: unknown): void
    openTabIn(sessionId: string, kind: string, options?: unknown): void
    closeIn(sessionId: string, tabId: string): void
  }
  connection: RuntimeContext['connection']
  shortcuts: {
    register(command: {
      id: string
      label: () => string
      aliases: readonly string[]
      defaults: Record<string, { code: string; modifiers: readonly string[] }>
      regions: readonly string[]
      modals: readonly string[]
      resolve: () => { status: 'handled'; run(): void } | { status: 'blocked'; reason: string } | { status: 'pass' }
    }): () => void
  }
}

/** Scoped context for session slots. */
export interface ClientScope extends ClientContext {
  workspaces: { list: WorkspaceListSource }
}

/** Client service dependencies. */
export const inject = ['slots', 'sidebarRightTabs', 'sidebarRight', 'connection', 'shortcuts']

/** Browser tab type takeover plus the body/title slots keyed by this implementation id. */
export function apply(ctx: ClientContext): void {
  console.info('[dsh-lan-browser] client loaded')

  injectStyles()
  runtime.start(ctx as unknown as RuntimeContext)
  ctx.effect(() => () => { runtime.stop() }, 'lan-browser:runtime')

  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: LAN_BROWSER_ID,
        kind: 'browser',
        priority: 'extension',
        multiple: true,
        keepMounted: true,
        title: () => '浏览器',
        guide: [
          {
            id: 'new',
            commandId: 'browser.new',
            order: 30,
            title: () => '浏览器',
            description: () => '打开网页，交给模型控制',
            icon: BrowserGlyph,
          },
        ],
      }),
    'lan-browser:tab-type',
  )

  ctx.inject(['workspaces'], scope => {
    scope.effect(
      () =>
        scope.slots.inject('sidebar.right.pane.tab', () =>
          scope.slots.register(
            {
              name: 'sidebar.right.pane.tab',
              key: LAN_BROWSER_ID,
              inject: (sessionId: string) => ({
                sessionId,
                bridge: desktopBrowserBridge(),
                workspaceKey: (signal: AbortSignal) => resolveWorkspaceKey(scope.workspaces.list, sessionId, signal),
              }),
            },
            LanBrowserBody,
          ),
        ),
      'lan-browser:body',
    )
  })

  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab.title', () =>
        ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: LAN_BROWSER_ID }, LanBrowserTitle),
      ),
    'lan-browser:title',
  )

  ctx.effect(
    () =>
      ctx.shortcuts.register({
        id: 'lan-browser.devtools',
        label: () => '开发者工具',
        aliases: ['F12'],
        defaults: {
          'desktop:windows': { code: 'F12', modifiers: [] },
          'desktop:macos': { code: 'F12', modifiers: [] },
        },
        regions: ['page', 'editable', 'terminal'],
        modals: [],
        resolve: () => {
          const tab = runtime.activeTab()
          if (tab === undefined) return { status: 'blocked', reason: '没有打开的浏览器标签页' }
          return { status: 'handled', run: () => { void openDevtoolsFor(tab) } }
        },
      }),
    'lan-browser:devtools-shortcut',
  )

  // Diagnostic surface used by the local acceptance harness and the e2e workflow.
  ;(globalThis as Record<string, unknown>).__DSH_LAN_BROWSER__ = {
    id: LAN_BROWSER_ID,
    openTab: (kind: string, options?: unknown) => { ctx.sidebarRight.openTab(kind, options) },
    openTabIn: (sessionId: string, kind: string, options?: unknown) => {
      ctx.sidebarRight.openTabIn(sessionId, kind, options)
    },
    tabs: () => runtime.snapshotTabs(),
    execute: (sessionId: string, tabId: string | undefined, op: string, args: Record<string, unknown> = {}) =>
      runtime.debugExecute(sessionId, tabId, op, args),
    devtools: (url: string, title: string) => runtime.requestDevtools(url, title),
    selfTest: () => runtime.selfTest(),
    restartDebug: () => runtime.restartDebug(),
  }
}

/** Desktop-only lease bridge exposed by the app preload. */
function desktopBrowserBridge(): unknown {
  const desktop = (globalThis as { dshDesktop?: { browser?: unknown } }).dshDesktop
  return desktop?.browser
}
