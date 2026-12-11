/** Idempotent style injection for the takeover body. */
const STYLE_ID = 'dsh-lan-browser-styles'

/** CSS mirrors the built-in browser shell: 38px toolbar, hairline border, app tokens. */
const CSS = `
.lan-browser-root{display:flex;flex:1 1 auto;flex-direction:column;height:100%;min-height:0;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base)}
.lan-browser-toolbar{box-sizing:border-box;display:flex;flex:none;align-items:center;gap:4px;height:38px;padding:5px 8px;border-bottom:.5px solid var(--dsw-alias-border-l3)}
.lan-browser-tool{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;flex:none}
.lan-browser-tool:hover:not(:disabled){background:var(--dsw-alias-bg-l2);color:var(--dsw-alias-label-primary)}
.lan-browser-tool:disabled{opacity:.4;cursor:default}
.lan-browser-address{flex:1 1 auto;min-width:0;height:26px;box-sizing:border-box;padding:0 8px;border:.5px solid var(--dsw-alias-border-l3);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font-size:12px;outline:none}
.lan-browser-address:focus{border-color:var(--dsw-alias-label-secondary)}
.lan-browser-content{position:relative;display:flex;flex:1 1 auto;min-height:0;min-width:0}
.lan-browser-viewport{display:flex;flex:1 1 auto;min-height:0;min-width:0}
.lan-browser-view{display:flex;flex:1 1 auto;width:100%;height:100%;min-height:0;min-width:0;border:0;-webkit-app-region:no-drag}
.lan-browser-failure{position:absolute;left:8px;right:8px;bottom:8px;display:flex;gap:8px;align-items:center;justify-content:space-between;padding:6px 8px;border-radius:6px;background:var(--dsw-alias-bg-l2);font-size:12px;color:var(--dsw-alias-label-secondary)}
.lan-browser-retry{padding:2px 8px;border:.5px solid var(--dsw-alias-border-l3);border-radius:5px;background:transparent;color:var(--dsw-alias-label-primary);font-size:12px;cursor:pointer}
.lan-browser-loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--dsw-alias-label-secondary);pointer-events:none}
.lan-browser-zoom{min-width:36px;text-align:center;font-size:11px;color:var(--dsw-alias-label-secondary);flex:none}
.lan-browser-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`

/** Add the stylesheet once per document. */
export function injectStyles(): void {
  if (document.getElementById(STYLE_ID) !== null) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
}
