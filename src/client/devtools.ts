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
      window.open(reply.url, '_blank', 'noopener')
      return
    }
    toast(reply.error === 'TARGET_NOT_FOUND' ? '未找到可调试的页面目标' : '开发者工具不可用，请用调试参数启动 DSH')
  } catch {
    toast('开发者工具请求失败')
  }
}

/** Small transient notice; the app has no toast service available to plugins. */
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
    'max-width:320px',
    'padding:8px 12px',
    'border-radius:8px',
    'background:var(--dsw-alias-bg-l2, #202020)',
    'color:var(--dsw-alias-label-primary, #fff)',
    'font-size:12px',
    'box-shadow:0 6px 24px rgba(0,0,0,.28)',
  ].join(';')
  document.body.appendChild(node)
  window.setTimeout(() => { node.remove() }, 3200)
}
