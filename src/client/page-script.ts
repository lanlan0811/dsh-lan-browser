/**
 * Injected page helper. The source is serialized into the guest with
 * `executeJavaScript`, so it must stay dependency-free and idempotent.
 */
export const PAGE_VERSION = 1

/** Object key owned by this plugin inside the guest page. */
export const PAGE_GLOBAL = '__DSH_LAN_BROWSER_PAGE__'

/** Self-contained guest script that builds snapshots, resolves refs and records console/network. */
export const PAGE_SCRIPT = String.raw`
(() => {
  const KEY = '__DSH_LAN_BROWSER_PAGE__'
  const VERSION = 1
  if (globalThis[KEY] && globalThis[KEY].version === VERSION) return

  const INTERACTIVE = 'a[href],button,input,select,textarea,summary,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="radio"],[role="switch"],[contenteditable="true"],[tabindex]:not([tabindex="-1"])'

  const state = {
    version: VERSION,
    snapshotId: 0,
    refs: new Map(),
    console: [],
    network: [],
    pickMode: false,
    pickResolve: null,
  }

  const trim = (value, max) => {
    const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim()
    return text.length > max ? text.slice(0, max) + '…' : text
  }

  const isVisible = (el) => {
    if (!(el instanceof Element)) return false
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return false
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none') return false
    if (Number(style.opacity) === 0) return false
    return true
  }

  const roleOf = (el) => {
    const explicit = el.getAttribute('role')
    if (explicit) return explicit
    const tag = el.tagName.toLowerCase()
    if (tag === 'a') return 'link'
    if (tag === 'button') return 'button'
    if (tag === 'select') return 'combobox'
    if (tag === 'textarea') return 'textbox'
    if (tag === 'summary') return 'button'
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase()
      if (type === 'checkbox') return 'checkbox'
      if (type === 'radio') return 'radio'
      if (type === 'submit' || type === 'button' || type === 'reset') return 'button'
      return 'textbox'
    }
    if (el.isContentEditable) return 'textbox'
    return tag
  }

  const nameOf = (el) => {
    const aria = el.getAttribute('aria-label')
    if (aria) return trim(aria, 120)
    const labelledby = el.getAttribute('aria-labelledby')
    if (labelledby) {
      const label = document.getElementById(labelledby)
      if (label) return trim(label.textContent, 120)
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      const placeholder = el.getAttribute('placeholder')
      if (placeholder) return trim(placeholder, 120)
      if (el.id) {
        const label = document.querySelector('label[for="' + CSS.escape(el.id) + '"]')
        if (label) return trim(label.textContent, 120)
      }
    }
    const title = el.getAttribute('title')
    if (title) return trim(title, 120)
    return trim(el.innerText || el.textContent, 120)
  }

  const rectOf = (el) => {
    const rect = el.getBoundingClientRect()
    return [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)]
  }

  const isInteractive = (el) => {
    try {
      return el.matches(INTERACTIVE)
    } catch {
      return false
    }
  }

  const snapshot = (options) => {
    const opts = options || {}
    const maxNodes = Math.max(20, Math.min(2000, Number(opts.maxNodes) || 800))
    const mode = opts.mode === 'full' ? 'full' : 'interactive'
    state.snapshotId += 1
    state.refs = new Map()
    for (const el of document.querySelectorAll('[data-lan-ref]')) el.removeAttribute('data-lan-ref')

    const nodes = []
    let truncated = false
    let index = 0

    const push = (node) => {
      if (nodes.length >= maxNodes) {
        truncated = true
        return false
      }
      nodes.push(node)
      return true
    }

    const walk = (el, depth) => {
      if (nodes.length >= maxNodes) {
        truncated = true
        return
      }
      if (!(el instanceof Element)) return
      const tag = el.tagName.toLowerCase()
      if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template' || tag === 'svg' || tag === 'canvas') return
      if (el.getAttribute('aria-hidden') === 'true') return
      if (!isVisible(el)) return

      if (isInteractive(el)) {
        index += 1
        const ref = 'e' + index
        state.refs.set(ref, el)
        el.setAttribute('data-lan-ref', ref)
        const inputType = el.tagName === 'INPUT' ? (el.getAttribute('type') || 'text').toLowerCase() : ''
        const node = {
          ref,
          depth,
          kind: roleOf(el),
          name: nameOf(el),
          rect: rectOf(el),
        }
        if (inputType === 'checkbox' || inputType === 'radio') node.checked = el.checked === true
        else if (inputType !== 'password' && 'value' in el && typeof el.value === 'string' && el.value !== '') node.value = trim(el.value, 120)
        if (el.disabled === true) node.disabled = true
        push(node)
        if (tag === 'select' || tag === 'textarea' || tag === 'input') return
      } else {
        const heading = /^h[1-6]$/.test(tag)
        const textLike = tag === 'p' || tag === 'li' || tag === 'td' || tag === 'th' || tag === 'dt' || tag === 'dd' || tag === 'figcaption' || tag === 'blockquote' || tag === 'label'
        if (heading || (textLike && mode === 'full')) {
          const text = trim(el.innerText || el.textContent, heading ? 160 : 240)
          if (text !== '') {
            push({ depth, kind: heading ? 'heading' : 'text', name: text, rect: rectOf(el) })
          }
        } else if (mode === 'full' && (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'main' || tag === 'nav' || tag === 'header' || tag === 'footer' || tag === 'aside')) {
          const text = trim(el.innerText, 120)
          if (text !== '' && el.childElementCount === 0) push({ depth, kind: 'text', name: text, rect: rectOf(el) })
        }
      }

      if (tag === 'iframe') {
        push({ depth, kind: 'frame', name: trim(el.getAttribute('src'), 120), rect: rectOf(el) })
        return
      }

      if (depth >= 14) return
      for (const child of el.children) walk(child, depth + 1)
    }

    if (document.body) walk(document.body, 0)

    return {
      snapshotId: state.snapshotId,
      nodes,
      truncated,
      title: document.title,
      url: location.href,
      scrollTop: Math.round(window.scrollY),
      scrollHeight: Math.round(document.documentElement.scrollHeight),
      viewport: { width: Math.round(window.innerWidth), height: Math.round(window.innerHeight) },
    }
  }

  const resolve = (ref) => {
    const el = state.refs.get(String(ref))
    if (!el || !el.isConnected) return null
    return el
  }

  const targetEl = (target) => {
    if (target == null) return null
    if (typeof target === 'string') return resolve(target)
    if (target.ref) return resolve(target.ref)
    if (target.selector) {
      try {
        return document.querySelector(String(target.selector))
      } catch {
        return null
      }
    }
    return null
  }

  const pointOf = (target) => {
    const el = targetEl(target)
    if (!el) return { error: 'SNAPSHOT_STALE' }
    el.scrollIntoView({ block: 'center', inline: 'center' })
    const rect = el.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return { error: 'ELEMENT_NOT_VISIBLE' }
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2), rect: rectOf(el) }
  }

  const setValue = (target, text, clear) => {
    const el = targetEl(target)
    if (!el) return { error: 'SNAPSHOT_STALE' }
    el.focus()
    if (el.isContentEditable) {
      if (clear !== false) el.textContent = ''
      el.textContent = (el.textContent || '') + String(text)
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: String(text) }))
      return { ok: true }
    }
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value')
    if (!descriptor || !descriptor.set) return { error: 'UNSUPPORTED_ELEMENT' }
    const next = clear === false ? (el.value || '') + String(text) : String(text)
    descriptor.set.call(el, next)
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: String(text) }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return { ok: true }
  }

  const select = (target, values) => {
    const el = targetEl(target)
    if (!el) return { error: 'SNAPSHOT_STALE' }
    if (!(el instanceof HTMLSelectElement)) return { error: 'UNSUPPORTED_ELEMENT' }
    const wanted = new Set((values || []).map(String))
    let changed = false
    for (const option of el.options) {
      const selected = wanted.has(option.value)
      if (option.selected !== selected) {
        option.selected = selected
        changed = true
      }
    }
    if (!changed) return { ok: true }
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return { ok: true }
  }

  const focusRef = (target) => {
    const el = targetEl(target)
    if (!el) return { error: 'SNAPSHOT_STALE' }
    el.focus()
    return { ok: true }
  }

  const clickJs = (target) => {
    const el = targetEl(target)
    if (!el) return { error: 'SNAPSHOT_STALE' }
    el.click()
    return { ok: true }
  }

  const evaluate = (code) => {
    try {
      const value = (0, eval)(String(code))
      if (value && typeof value.then === 'function') {
        return Promise.resolve(value).then(result => ({ ok: true, value: safe(result) }), error => ({ ok: false, error: String(error && error.message || error) }))
      }
      return { ok: true, value: safe(value) }
    } catch (error) {
      return { ok: false, error: String(error && error.message || error) }
    }
  }

  const safe = (value) => {
    try {
      return JSON.parse(JSON.stringify(value))
    } catch {
      return String(value)
    }
  }

  const pushRing = (ring, entry, cap) => {
    ring.push(entry)
    if (ring.length > cap) ring.splice(0, ring.length - cap)
  }

  const installHooks = () => {
    if (state.hooks) return
    state.hooks = true
    const levels = ['log', 'info', 'warn', 'error', 'debug']
    for (const level of levels) {
      const original = console[level]
      if (typeof original !== 'function') continue
      console[level] = function (...args) {
        try {
          pushRing(state.console, { level, text: args.map(a => typeof a === 'string' ? a : safe(a)).join(' ').slice(0, 4000), ts: Date.now() }, 500)
        } catch {}
        return original.apply(this, args)
      }
    }
    window.addEventListener('error', event => {
      pushRing(state.console, { level: 'error', text: String(event.message || event.error || 'error'), ts: Date.now() }, 500)
    })
    window.addEventListener('unhandledrejection', event => {
      pushRing(state.console, { level: 'error', text: 'unhandledrejection: ' + String(event.reason), ts: Date.now() }, 500)
    })
    if (typeof fetch === 'function') {
      const originalFetch = fetch
      globalThis.fetch = function (...args) {
        const started = Date.now()
        const input = args[0]
        const url = typeof input === 'string' ? input : (input && input.url) || ''
        const method = (args[1] && args[1].method) || (input && input.method) || 'GET'
        return originalFetch.apply(this, args).then(response => {
          pushRing(state.network, { method: String(method).toUpperCase(), url: String(url), status: response.status, durationMs: Date.now() - started, ts: started }, 500)
          return response
        }, error => {
          pushRing(state.network, { method: String(method).toUpperCase(), url: String(url), status: 0, error: String(error && error.message || error), durationMs: Date.now() - started, ts: started }, 500)
          throw error
        })
      }
    }
    if (typeof XMLHttpRequest === 'function') {
      const open = XMLHttpRequest.prototype.open
      const send = XMLHttpRequest.prototype.send
      XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        this.__lan = { method: String(method).toUpperCase(), url: String(url), ts: Date.now() }
        return open.call(this, method, url, ...rest)
      }
      XMLHttpRequest.prototype.send = function (...args) {
        const info = this.__lan || { method: 'GET', url: '', ts: Date.now() }
        this.addEventListener('loadend', () => {
          pushRing(state.network, { method: info.method, url: info.url, status: this.status, durationMs: Date.now() - info.ts, ts: info.ts }, 500)
        })
        return send.apply(this, args)
      }
    }
  }

  installHooks()

  const startPick = () => {
    if (state.pickMode) return
    state.pickMode = true
    const overlay = document.createElement('div')
    overlay.setAttribute('data-lan-pick-overlay', '')
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483646;cursor:crosshair;background:transparent;'
    const highlight = document.createElement('div')
    highlight.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #4c8dff;background:rgba(76,141,255,0.12);display:none;'
    document.documentElement.append(overlay, highlight)
    let target = null
    const cleanup = () => {
      state.pickMode = false
      state.pickResolve = null
      overlay.remove()
      highlight.remove()
    }
    const move = (event) => {
      overlay.style.pointerEvents = 'none'
      target = document.elementFromPoint(event.clientX, event.clientY)
      overlay.style.pointerEvents = 'auto'
      if (!target) return
      const rect = target.getBoundingClientRect()
      highlight.style.display = 'block'
      highlight.style.left = rect.left + 'px'
      highlight.style.top = rect.top + 'px'
      highlight.style.width = rect.width + 'px'
      highlight.style.height = rect.height + 'px'
    }
    const click = (event) => {
      event.preventDefault()
      event.stopPropagation()
      const el = target
      cleanup()
      if (!el) return
      const ref = el.getAttribute('data-lan-ref') || ''
      state.pickResolve && state.pickResolve({ ref, selector: selectorOf(el), name: nameOf(el), rect: rectOf(el) })
    }
    const key = (event) => {
      if (event.key === 'Escape') {
        cleanup()
        state.pickResolve && state.pickResolve(null)
      }
    }
    overlay.addEventListener('mousemove', move)
    overlay.addEventListener('click', click)
    document.addEventListener('keydown', key, true)
    state.pickResolve = (value) => {
      document.removeEventListener('keydown', key, true)
      state.pickResolve = null
      if (state.pickWait) {
        const wait = state.pickWait
        state.pickWait = null
        wait(value)
      }
    }
  }

  const selectorOf = (el) => {
    if (el.id) return '#' + CSS.escape(el.id)
    const parts = []
    let node = el
    while (node && node.nodeType === 1 && parts.length < 5) {
      let part = node.tagName.toLowerCase()
      if (node.classList.length > 0) part += '.' + [...node.classList].slice(0, 2).map(c => CSS.escape(c)).join('.')
      const parent = node.parentElement
      if (parent) {
        const siblings = [...parent.children].filter(c => c.tagName === node.tagName)
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')'
      }
      parts.unshift(part)
      node = parent
      if (node === document.body) break
    }
    return parts.join(' > ')
  }

  const pick = (timeoutMs) => {
    startPick()
    return new Promise(resolvePick => {
      const timer = setTimeout(() => {
        if (state.pickWait) {
          state.pickWait = null
          state.pickResolve && state.pickResolve(null)
          resolvePick(null)
        }
      }, Math.max(1000, Math.min(120000, Number(timeoutMs) || 60000)))
      state.pickWait = (value) => {
        clearTimeout(timer)
        resolvePick(value)
      }
    })
  }

  globalThis[KEY] = {
    version: VERSION,
    snapshot,
    resolve,
    pointOf,
    setValue,
    select,
    focusRef,
    clickJs,
    evaluate,
    console: () => state.console.slice(-500),
    clearConsole: () => { state.console.length = 0; return true },
    network: () => state.network.slice(-500),
    clearNetwork: () => { state.network.length = 0; return true },
    pick,
    selectorOf,
  }
})()
`
