import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { TabInfo } from '../types.ts'
import { PAGE_SCRIPT } from './page-script.ts'
import { runPageOp } from './page-ops.ts'
import { openDevtoolsFor } from './devtools.ts'
import { runtime, type Executor } from './runtime.ts'

/** Lease bridge exposed by the desktop preload. */
export interface DesktopBridge {
  acquire(workspace: string): Promise<{ lease: string; partition: string }>
  release(lease: string): Promise<void>
  onOpenRequested(lease: string, listener: (url: string) => void): () => void
}

/** Native image returned by `webview.capturePage()`. */
interface WebviewImage {
  toDataURL(): string
  getSize(): { width: number; height: number }
}

/** Electron `<webview>` surface used by the body. */
interface WebviewElement extends HTMLElement {
  loadURL(url: string): Promise<void>
  getURL(): string
  goBack(): void
  goForward(): void
  reload(): void
  stop(): void
  canGoBack(): boolean
  canGoForward(): boolean
  capturePage(): Promise<WebviewImage>
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>
  sendInputEvent(event: Record<string, unknown>): void
  setZoomFactor?(factor: number): void
  clearHistory?(): void
}

/** Body props contributed by the sidebar seat. */
export interface BodyProps {
  useTabInfo?: () => TabInfo
  sessionId?: string
  bridge?: unknown
  workspaceKey?: (signal: AbortSignal) => Promise<string>
}

interface FrameState {
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  failure: string | undefined
}

const EMPTY_FRAME: FrameState = { url: '', title: '', loading: true, canGoBack: false, canGoForward: false, failure: undefined }

/** Programmable browser body: toolbar + Electron guest + command executor. */
export function LanBrowserBody(props: BodyProps): ReactNode {
  const info = props.useTabInfo !== undefined ? props.useTabInfo() : undefined
  const tab = info?.tab
  const initialUrl = useRef(tab?.navigation.params?.url ?? '')
  const hostRef = useRef<HTMLDivElement>(null)
  const [frame, setFrame] = useState<FrameState>(EMPTY_FRAME)
  const [draft, setDraft] = useState(initialUrl.current)
  const [zoom, setZoom] = useState(100)
  const zoomRef = useRef(100)
  zoomRef.current = zoom
  const [attempt, setAttempt] = useState(0)

  // The inject face may hand out fresh function identities on every render; keep the
  // latest props in a ref so the guest is not remounted for cosmetic updates.
  const propsRef = useRef(props)
  propsRef.current = props
  const actionsRef = useRef(tab?.actions)
  actionsRef.current = tab?.actions

  useEffect(() => {
    setDraft(frame.url === '' ? initialUrl.current : frame.url)
  }, [frame.url])

  useEffect(() => {
    if (tab === undefined) return
    const host = hostRef.current
    const current = propsRef.current
    const bridge = current.bridge as DesktopBridge | undefined
    const workspaceKey = current.workspaceKey
    const sessionId = current.sessionId ?? ''
    if (host === null || bridge === undefined || workspaceKey === undefined) {
      setFrame(current => ({ ...current, failure: '需要桌面版才能嵌入可编程 webview' }))
      return
    }

    let disposed = false
    let view: WebviewElement | undefined
    let lease: string | undefined
    let offOpen: (() => void) | undefined
    let resolveReady: () => void = () => {}
    const ready = new Promise<void>(resolve => { resolveReady = resolve })
    const lifetime = new AbortController()
    const failureRef = { value: undefined as string | undefined }
    const titleRef = { value: '' }
    const loadingRef = { value: true }

    const fail = (message: string): void => {
      if (failureRef.value !== undefined) return
      failureRef.value = message
      loadingRef.value = false
      setFrame(current => ({ ...current, loading: false, failure: message }))
    }

    const executor: Executor = {
      tabId: tab.id,
      sessionId,
      ready,
      failure: () => failureRef.value,
      meta: () => ({
        tabId: tab.id,
        sessionId,
        url: view?.getURL() ?? initialUrl.current,
        title: titleRef.value,
        loading: loadingRef.value,
      }),
      execute: async (op, args) => {
        const guest = view
        if (guest === undefined) throw Object.assign(new Error('webview is not attached yet'), { code: 'GUEST_NOT_READY' })
        if (failureRef.value !== undefined) throw Object.assign(new Error(failureRef.value), { code: 'GUEST_ATTACH_REJECTED' })
        if (op === 'screenshot') {
          if (args.fullPage === true) throw Object.assign(new Error('full-page capture needs debug mode'), { code: 'UNSUPPORTED' })
          if (typeof guest.capturePage !== 'function') throw Object.assign(new Error('capturePage is unavailable'), { code: 'UNSUPPORTED' })
          const image = await guest.capturePage()
          const size = image.getSize()
          return { dataUrl: image.toDataURL(), width: size.width, height: size.height }
        }
        if (op === 'navigate') {
          await navigate(guest, args)
          return executor.meta()
        }
        const timeoutMs = op === 'wait' ? Math.max(1000, Math.min(120000, Number(args.timeoutMs) || 15000)) : 30000
        const value = await runPageOp(guest, op, args, timeoutMs)
        if (op === 'snapshot' && value !== null && typeof value === 'object') {
          return { tabId: tab.id, ...(value as Record<string, unknown>) }
        }
        return value
      },
    }
    const unregister = runtime.register(executor)
    const attachTimeout = setTimeout(() => {
      if (view === undefined) fail('webview 未能在 15 秒内挂载')
      resolveReady()
    }, 15_000)

    void (async () => {
      try {
        const workspace = await workspaceKey(lifetime.signal)
        if (disposed) return
        const reservation = await bridge.acquire(workspace)
        if (disposed) {
          await bridge.release(reservation.lease)
          return
        }
        lease = reservation.lease
        const element = document.createElement('webview') as WebviewElement
        element.className = 'lan-browser-view'
        element.setAttribute('name', reservation.lease)
        element.setAttribute('partition', reservation.partition)
        element.setAttribute('allowpopups', '')
        element.setAttribute('data-sidebar-browser-frame', 'webview')
        element.setAttribute('src', `about:blank#${reservation.lease}`)
        view = element

        let initialLoaded = false
        element.addEventListener('dom-ready', () => {
          clearTimeout(attachTimeout)
          void element.executeJavaScript(PAGE_SCRIPT).catch(() => {})
          element.setZoomFactor?.(zoomRef.current / 100)
          if (initialLoaded) return
          initialLoaded = true
          try {
            element.clearHistory?.()
          } catch {
            // Older Electron builds may not expose clearHistory; the lease entry is harmless.
          }
          const target = initialUrl.current
          if (target === '') {
            loadingRef.value = false
            setFrame(currentFrame => ({ ...currentFrame, loading: false }))
            resolveReady()
            return
          }
          element.loadURL(target).then(
            () => { resolveReady() },
            (error: unknown) => {
              const message = error instanceof Error ? error.message : String(error)
              // A superseding navigation (reload/redirect) surfaces as ERR_ABORTED; it is not a failure.
              if (/ERR_ABORTED|\(-3\)/u.test(message)) {
                resolveReady()
                return
              }
              fail(`加载失败：${message}`)
              resolveReady()
            },
          )
        })
        element.addEventListener('page-title-updated', (event: Event) => {
          const title = (event as unknown as { title?: string }).title ?? ''
          titleRef.value = title
          setFrame(current => ({ ...current, title }))
        })
        element.addEventListener('did-navigate', (event: Event) => {
          const url = (event as unknown as { url?: string }).url ?? ''
          setFrame(current => ({ ...current, url, canGoBack: element.canGoBack(), canGoForward: element.canGoForward() }))
        })
        element.addEventListener('did-navigate-in-page', (event: Event) => {
          const url = (event as unknown as { url?: string }).url ?? ''
          setFrame(current => ({ ...current, url }))
        })
        element.addEventListener('did-start-loading', () => {
          loadingRef.value = true
          setFrame(current => ({ ...current, loading: true }))
        })
        element.addEventListener('did-stop-loading', () => {
          loadingRef.value = false
          setFrame(current => ({ ...current, loading: false, canGoBack: element.canGoBack(), canGoForward: element.canGoForward() }))
        })
        element.addEventListener('did-fail-load', (event: Event) => {
          const detail = event as unknown as { errorCode?: number; errorDescription?: string }
          if (detail.errorCode === -3) return
          fail(`加载失败（${String(detail.errorCode ?? '?')}）：${detail.errorDescription ?? 'unknown'}`)
        })
        element.addEventListener('crashed', () => { fail('页面进程崩溃') })

        offOpen = bridge.onOpenRequested(reservation.lease, url => {
          actionsRef.current?.openTab('browser', { params: { url }, revealIfOpened: false })
        })

        host.appendChild(element)
      } catch (error) {
        fail(`挂载失败：${error instanceof Error ? error.message : String(error)}`)
        resolveReady()
      }
    })()

    return () => {
      disposed = true
      lifetime.abort()
      clearTimeout(attachTimeout)
      unregister()
      offOpen?.()
      try {
        view?.remove()
      } catch {
        // The element may already be detached.
      }
      view = undefined
      const released = lease
      lease = undefined
      if (released !== undefined) {
        void bridge.release(released).catch(() => {})
      }
    }
  }, [attempt, tab?.id])

  const guest = (): WebviewElement | undefined => {
    const element = hostRef.current?.querySelector('webview')
    return (element ?? undefined) as WebviewElement | undefined
  }

  const goBack = (): void => { guest()?.goBack() }
  const goForward = (): void => { guest()?.goForward() }
  const reload = (): void => { guest()?.reload() }
  const stop = (): void => { guest()?.stop() }
  const applyZoom = (next: number): void => {
    const bounded = Math.max(75, Math.min(200, Math.round(next / 10) * 10))
    setZoom(bounded)
    guest()?.setZoomFactor?.(bounded / 100)
  }
  const external = (): void => {
    if (frame.url !== '') window.open(frame.url, '_blank', 'noopener,noreferrer')
  }
  const submit = (event: { preventDefault(): void }): void => {
    event.preventDefault()
    const target = draft.trim()
    if (!/^https?:\/\//u.test(target)) return
    void guest()?.loadURL(target)
  }

  return (
    <div className="lan-browser-root">
      <form className="lan-browser-toolbar" onSubmit={submit}>
        <button type="button" className="lan-browser-tool" aria-label="后退" title="后退" disabled={!frame.canGoBack} onClick={goBack}><ChevronLeft /></button>
        <button type="button" className="lan-browser-tool" aria-label="前进" title="前进" disabled={!frame.canGoForward} onClick={goForward}><ChevronRight /></button>
        <button type="button" className="lan-browser-tool" aria-label="刷新" title="刷新" disabled={frame.url === ''} onClick={reload}><Refresh /></button>
        {frame.loading && frame.url !== '' && (
          <button type="button" className="lan-browser-tool" aria-label="停止" title="停止" onClick={stop}><Stop /></button>
        )}
        <input
          className="lan-browser-address"
          value={draft}
          spellCheck={false}
          aria-label="地址"
          placeholder="输入地址"
          onChange={event => { setDraft(event.currentTarget.value) }}
        />
        <button type="submit" className="lan-browser-tool" aria-label="前往" title="前往"><Go /></button>
        <button type="button" className="lan-browser-tool" aria-label="缩小" title="缩小" onClick={() => { applyZoom(zoom - 10) }} disabled={zoom <= 75}><ZoomOut /></button>
        <span className="lan-browser-zoom" aria-live="polite">{zoom}%</span>
        <button type="button" className="lan-browser-tool" aria-label="放大" title="放大" onClick={() => { applyZoom(zoom + 10) }} disabled={zoom >= 200}><ZoomIn /></button>
        <button type="button" className="lan-browser-tool" aria-label="在系统浏览器打开" title="在系统浏览器打开" disabled={frame.url === ''} onClick={external}><External /></button>
        <button type="button" className="lan-browser-tool" aria-label="开发者工具" title="开发者工具（需调试模式）" onClick={() => { void openDevtoolsFor(runtime.find(props.sessionId ?? '', tab?.id)) }}><Code /></button>
      </form>
      <div className="lan-browser-content">
        <div ref={hostRef} className="lan-browser-viewport" aria-busy={frame.loading} />
        {frame.failure !== undefined && (
          <div className="lan-browser-failure" role="alert">
            <span>{frame.failure}</span>
            <button type="button" className="lan-browser-retry" onClick={() => { setFrame(EMPTY_FRAME); setAttempt(value => value + 1) }}>重试</button>
          </div>
        )}
        {frame.failure === undefined && frame.loading && frame.url === '' && (
          <div className="lan-browser-loading" role="status">正在准备页面…</div>
        )}
      </div>
    </div>
  )
}

/** Tab chip label: host plus the initial page host when known. */
export function LanBrowserTitle(props: { useTabInfo?: () => TabInfo }): ReactNode {
  const info = props.useTabInfo !== undefined ? props.useTabInfo() : undefined
  const url = info?.tab.navigation.params?.url
  return <span className="lan-browser-title">{url === undefined ? '浏览器' : compactUrl(url)}</span>
}

/** Compact host label for the tab chip. */
function compactUrl(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** Navigate one guest and wait for the resulting load to settle. */
async function navigate(guest: WebviewElement, args: Record<string, unknown>): Promise<void> {
  const action = String(args.action)
  try {
    if (action === 'goto') {
      const url = typeof args.url === 'string' ? args.url : ''
      if (url === '') throw new Error('missing url')
      await guest.loadURL(url)
    } else if (action === 'back') {
      guest.goBack()
      await waitForIdle(guest)
    } else if (action === 'forward') {
      guest.goForward()
      await waitForIdle(guest)
    } else if (action === 'reload') {
      guest.reload()
      await waitForIdle(guest)
    } else if (action === 'stop') {
      guest.stop()
    } else {
      throw new Error(`unsupported navigation action ${action}`)
    }
  } catch (error) {
    throw Object.assign(new Error(`navigation failed: ${error instanceof Error ? error.message : String(error)}`), { code: 'NAVIGATION_FAILED' })
  }
}

/** Wait until the guest stops loading, tolerating aborted loads. */
function waitForIdle(guest: WebviewElement, timeoutMs = 30_000): Promise<void> {
  return new Promise(resolve => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      guest.removeEventListener('did-stop-loading', finish)
      guest.removeEventListener('did-fail-load', finish)
      resolve()
    }
    const timer = setTimeout(finish, timeoutMs)
    guest.addEventListener('did-stop-loading', finish)
    guest.addEventListener('did-fail-load', finish)
  })
}

function ChevronLeft(): ReactNode {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M10 3L5 8l5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

function ChevronRight(): ReactNode {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M6 3l5 5-5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

function Refresh(): ReactNode {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5V6h-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

function Stop(): ReactNode {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M5 5h6v6H5z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>
}

function Go(): ReactNode {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M3 8h9M8.5 4.5L12 8l-3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

function External(): ReactNode {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M6.5 3H13v6.5M13 3L6 10M11 9.5V13H3V5h3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

function Code(): ReactNode {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

function ZoomIn(): ReactNode {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.5" /><path d="M10.5 10.5L14 14M5 7h4M7 5v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
}

function ZoomOut(): ReactNode {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.5" /><path d="M10.5 10.5L14 14M5 7h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
}
