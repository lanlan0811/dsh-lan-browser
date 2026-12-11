/** Idempotent style injection for the takeover body. */
const STYLE_ID = 'dsh-lan-browser-styles'

/** CSS mirrors the built-in browser shell: 38px toolbar, hairline border, app tokens. */
const CSS = `
.lan-browser-root{display:flex;flex:1 1 auto;flex-direction:column;height:100%;min-height:0;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base)}
.lan-browser-toolbar{box-sizing:border-box;display:flex;flex:none;align-items:center;gap:6px;height:38px;padding:5px 8px;border-bottom:.5px solid var(--dsw-alias-border-l3)}
.lan-browser-brand{display:inline-flex;align-items:center;height:22px;padding:0 6px;border-radius:6px;background:var(--dsw-alias-bg-l2);font-size:11px;font-weight:600;letter-spacing:.04em}
.lan-browser-address{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--dsw-alias-label-secondary)}
.lan-browser-empty{display:flex;flex:1 1 auto;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;text-align:center}
.lan-browser-empty-title{margin:0;font-size:13px;font-weight:600}
.lan-browser-empty-hint{margin:0;max-width:320px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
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
