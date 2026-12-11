import { runtime, type Executor } from './runtime.ts'

/** Ask the Host for the DevTools URL and open it in the system browser. */
export async function openDevtoolsFor(executor: Executor | undefined): Promise<void> {
  if (executor === undefined) {
    toast('没有打开的浏览器标签页')
    return
  }
  const meta = executor.meta()
  try {
    const reply = await runtime.requestDevtools(meta.url, meta.title)
    if (reply.ok === true && typeof reply.url === 'string') {
      openDevtoolsWindow(reply.url)
      return
    }
    showDevtoolsDialog(reply.error ?? 'CDP_UNAVAILABLE', reply.command, reply.port)
  } catch {
    showDevtoolsDialog('CDP_UNAVAILABLE', undefined, undefined)
  }
}

let devtoolsWindow: Window | null = null

/**
 * Reuse one DevTools tab. A target id belongs to one page instance, so after a
 * restart or tab recreation the old tab would sit on a dead WebSocket; closing
 * and reopening the named window re-points it at the current target.
 */
function openDevtoolsWindow(url: string): void {
  if (devtoolsWindow !== null && !devtoolsWindow.closed) {
    try {
      devtoolsWindow.close()
    } catch {
      // A closed or navigated-away window is replaced below.
    }
  }
  devtoolsWindow = window.open(url, 'dsh-lan-browser-devtools')
  if (devtoolsWindow === null) window.open(url, '_blank', 'noopener')
}

const DIALOG_ID = 'dsh-lan-browser-devtools-dialog'

/** Readable, actionable dialog shown when the debug port is closed. */
export function showDevtoolsDialog(error: string, command?: string, port?: number): void {
  document.getElementById(DIALOG_ID)?.remove()

  const overlay = document.createElement('div')
  overlay.id = DIALOG_ID
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:2147483646',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'padding:24px',
    'background:rgba(0,0,0,.45)',
  ].join(';')

  const card = document.createElement('div')
  card.style.cssText = [
    'width:min(440px,100%)',
    'box-sizing:border-box',
    'padding:20px',
    'border-radius:12px',
    'background:var(--dsw-alias-bg-base,#1f1f1f)',
    'color:var(--dsw-alias-label-primary,#fff)',
    'border:.5px solid var(--dsw-alias-border-l3,rgba(255,255,255,.16))',
    'box-shadow:0 18px 48px rgba(0,0,0,.45)',
    'font-size:13px',
    'line-height:1.7',
    'font-family:var(--dsw-font-family,inherit)',
  ].join(';')

  const title = document.createElement('h2')
  title.textContent = '开发者工具需要调试模式'
  title.style.cssText = 'margin:0 0 8px;font-size:15px;font-weight:600;'

  const body = document.createElement('p')
  body.textContent =
    error === 'TARGET_NOT_FOUND'
      ? '调试端口已开启，但还没找到这个标签页的调试目标。刷新页面后再试，或重启 DSH。'
      : '打包版 DSH 默认关闭了页面内的 DevTools。以调试端口启动后，按 F12 会在系统浏览器打开完整的 Chrome DevTools。'
  body.style.cssText = 'margin:0 0 12px;color:var(--dsw-alias-label-secondary,#c9c9c9);'

  const label = document.createElement('div')
  label.textContent = '启动命令'
  label.style.cssText = 'margin:0 0 6px;font-size:12px;color:var(--dsw-alias-label-tertiary,#9a9a9a);'

  const code = document.createElement('pre')
  code.textContent = command ?? `"DeepSeek Harness.exe" --remote-debugging-port=${String(port ?? 9222)}`
  code.style.cssText = [
    'margin:0 0 14px',
    'padding:10px 12px',
    'border-radius:8px',
    'background:var(--dsw-alias-bg-l2,#2a2a2a)',
    'color:var(--dsw-alias-label-primary,#fff)',
    'font-family:var(--dsw-font-family-mono,Consolas,monospace)',
    'font-size:12px',
    'line-height:1.6',
    'white-space:pre-wrap',
    'word-break:break-all',
    'user-select:text',
  ].join(';')

  const note = document.createElement('p')
  note.textContent = '点「以调试模式重启」会自动关闭并重新打开 DSH，会话记录保留。'
  note.style.cssText = 'margin:0 0 16px;font-size:12px;color:var(--dsw-alias-label-tertiary,#9a9a9a);'

  const actions = document.createElement('div')
  actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;'

  const button = (text: string, primary: boolean): HTMLButtonElement => {
    const element = document.createElement('button')
    element.type = 'button'
    element.textContent = text
    element.style.cssText = [
      'height:30px',
      'padding:0 12px',
      'border-radius:7px',
      'font-size:13px',
      'cursor:pointer',
      primary
        ? 'border:0;background:var(--dsw-alias-brand-primary,#4d6bfe);color:#fff'
        : 'border:.5px solid var(--dsw-alias-border-l3,rgba(255,255,255,.2));background:transparent;color:var(--dsw-alias-label-primary,#fff)',
    ].join(';')
    return element
  }

  const close = (): void => { overlay.remove() }
  const cancel = button('取消', false)
  cancel.addEventListener('click', close)

  const copy = button('复制命令', false)
  copy.addEventListener('click', () => {
    void navigator.clipboard.writeText(code.textContent ?? '').then(() => {
      copy.textContent = '已复制'
      window.setTimeout(() => { copy.textContent = '复制命令' }, 1500)
    }, () => {
      copy.textContent = '复制失败'
    })
  })

  const restart = button('以调试模式重启', true)
  restart.addEventListener('click', () => {
    restart.disabled = true
    restart.textContent = '正在重启…'
    void runtime.restartDebug().then(reply => {
      if (reply.ok !== true) {
        restart.disabled = false
        restart.textContent = '以调试模式重启'
        if (reply.error === 'HOST_OUTDATED') {
          note.textContent = 'Host 端还是旧版本（客户端已热更新，Host 需要重启加载）。请完全退出 DSH 再打开，然后按 F12。'
        } else {
          note.textContent = `重启失败：${reply.error ?? '未知错误'}。请手动执行上面的命令。`
        }
        note.style.color = 'var(--dsw-alias-label-danger,#ff6b6b)'
      }
    }, () => {
      restart.disabled = false
      restart.textContent = '以调试模式重启'
      note.textContent = '重启请求失败，请手动执行上面的命令。'
    })
  })

  overlay.addEventListener('click', event => { if (event.target === overlay) close() })
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      close()
      document.removeEventListener('keydown', onKey, true)
    }
  }
  document.addEventListener('keydown', onKey, true)

  actions.append(cancel, copy, restart)
  card.append(title, body, label, code, note, actions)
  overlay.append(card)
  document.body.append(overlay)
  restart.focus()
}

/** Small transient notice for non-blocking failures. */
export function toast(message: string): void {
  const id = 'dsh-lan-browser-toast'
  document.getElementById(id)?.remove()
  const node = document.createElement('div')
  node.id = id
  node.textContent = message
  node.style.cssText = [
    'position:fixed',
    'right:16px',
    'bottom:16px',
    'z-index:2147483647',
    'max-width:360px',
    'padding:10px 14px',
    'border-radius:8px',
    'background:var(--dsw-alias-bg-l2,#2a2a2a)',
    'color:var(--dsw-alias-label-primary,#fff)',
    'font-size:13px',
    'line-height:1.6',
    'border:.5px solid var(--dsw-alias-border-l3,rgba(255,255,255,.16))',
    'box-shadow:0 10px 28px rgba(0,0,0,.4)',
  ].join(';')
  document.body.appendChild(node)
  window.setTimeout(() => { node.remove() }, 3200)
}
