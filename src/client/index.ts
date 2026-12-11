import { LanBrowserBody, LanBrowserTitle } from './body.tsx'
import { injectStyles } from './styles.ts'

/** Stable identity of this implementation; the sidebar seat dispatches body/title slots by it. */
export const LAN_BROWSER_ID = 'dsh-lan-browser'

/** Minimal structural surface of the client Cordis context. */
export interface ClientContext {
  effect(effect: () => (() => void) | void, label?: string): () => void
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
  }
}

/** Client service dependencies. */
export const inject = ['slots', 'sidebarRightTabs', 'sidebarRight']

/** Browser tab type takeover plus the body/title slots keyed by this implementation id. */
export function apply(ctx: ClientContext): void {
  console.info('[dsh-lan-browser] client loaded')

  ctx.effect(() => {
    injectStyles()
  }, 'lan-browser:styles')

  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: LAN_BROWSER_ID,
        kind: 'browser',
        priority: 'extension',
        multiple: true,
        keepMounted: true,
        title: () => '浏览器',
      }),
    'lan-browser:tab-type',
  )

  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab', () =>
        ctx.slots.register({ name: 'sidebar.right.pane.tab', key: LAN_BROWSER_ID }, LanBrowserBody),
      ),
    'lan-browser:body',
  )

  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab.title', () =>
        ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: LAN_BROWSER_ID }, LanBrowserTitle),
      ),
    'lan-browser:title',
  )

  // Diagnostic surface used by the local acceptance harness and e2e workflow.
  ;(globalThis as Record<string, unknown>).__DSH_LAN_BROWSER__ = {
    id: LAN_BROWSER_ID,
    openTab: (kind: string, options?: unknown) => { ctx.sidebarRight.openTab(kind, options) },
    openTabIn: (sessionId: string, kind: string, options?: unknown) => {
      ctx.sidebarRight.openTabIn(sessionId, kind, options)
    },
  }
}
