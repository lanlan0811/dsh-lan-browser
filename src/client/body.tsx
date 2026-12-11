import type { ReactNode } from 'react'
import type { TabInfo } from '../types.ts'

/** Body props contributed by the sidebar seat. */
export interface BodyProps {
  useTabInfo?: () => TabInfo
}

/**
 * Placeholder body for the takeover milestone. The programmable webview,
 * toolbar and agent bus are added incrementally; this shell already proves the
 * extension registration and slot dispatch.
 */export function LanBrowserBody(props: BodyProps): ReactNode {
  const info = props.useTabInfo?.()
  const tab = info?.tab
  const url = tab?.navigation.params?.url
  return (
    <div className="lan-browser-root">
      <div className="lan-browser-toolbar">
        <span className="lan-browser-brand">LAN</span>
        <span className="lan-browser-address" title={url}>
          {url ?? '还没有打开页面'}
        </span>
      </div>
      <div className="lan-browser-empty">
        <p className="lan-browser-empty-title">浏览器已由 dsh-lan-browser 接管</p>
        <p className="lan-browser-empty-hint">
          可编程 webview 与 browser_* 工具将在后续里程碑接入。当前 tab：{tab?.id ?? 'unknown'}
        </p>
      </div>
    </div>
  )
}

/** Tab chip label: host plus the initial page host when known. */
export function LanBrowserTitle(props: { useTabInfo?: () => TabInfo }): ReactNode {
  const info = props.useTabInfo?.()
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
