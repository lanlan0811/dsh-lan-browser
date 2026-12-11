import Schema from '@deepseek-ai/schemastery'
import { BrowserBus } from './bus.ts'
import { CdpHub } from './cdp.ts'
import { createRemoteService } from './remote.ts'
import { createTools } from './tools.ts'
import type { HostContext } from './types.ts'

/** Cordis plugin name. */
export const name = 'dsh-lan-browser'

/** Services the Host half waits for. */
export const inject = ['tools']

/** Configuration exposed through the DSH settings page. */
export interface Config {
  paused: boolean
  evaluate: 'disabled' | 'enabled'
  approval: 'high-risk' | 'none'
  allowPrivateNetwork: boolean
  debugPort: number
  devtoolsFrontend: 'auto' | 'local' | 'hosted' | 'none'
  devtoolsFrontendDir: string
  frontendPort: number
  audit: boolean
  auditDir: string
  screenshotDir: string
  maxTabs: number
  snapshotMaxNodes: number
  pollHoldMs: number
}

/** Validated configuration with defaults. */
export const Config: Schema<Config> = Schema.object({
  paused: Schema.boolean().default(false),
  evaluate: Schema.union(['disabled', 'enabled']).default('disabled'),
  approval: Schema.union(['high-risk', 'none']).default('high-risk'),
  allowPrivateNetwork: Schema.boolean().default(true),
  debugPort: Schema.number().default(9222),
  devtoolsFrontend: Schema.union(['auto', 'local', 'hosted', 'none']).default('auto'),
  devtoolsFrontendDir: Schema.string().default(''),
  frontendPort: Schema.number().default(8787),
  audit: Schema.boolean().default(true),
  auditDir: Schema.string().default(''),
  screenshotDir: Schema.string().default(''),
  maxTabs: Schema.number().default(5),
  snapshotMaxNodes: Schema.number().default(800),
  pollHoldMs: Schema.number().default(25000),
})

/** Wire the bus, the Remote service and the model-facing tools. */
export function apply(ctx: HostContext, config: Config): void {
  console.info(`[dsh-lan-browser] host loaded (paused=${String(config.paused)})`)

  const bus = new BrowserBus(config.pollHoldMs)
  const hub = new CdpHub(config.debugPort)
  const disposeService = provideService(ctx, createRemoteService(bus, config))
  const dispose = (): void => {
    hub.dispose()
    disposeService?.()
    bus.dispose()
  }
  if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'lan-browser:bus')
  else dispose

  for (const definition of createTools(ctx, bus, config, hub)) ctx.tools.register(definition)
}

/** Register the SRC Remote service on whichever context facade is available. */
function provideService(ctx: HostContext, service: object): (() => void) | undefined {
  if (typeof ctx.provide === 'function') {
    const dispose = ctx.provide('lanBrowser', service)
    return typeof dispose === 'function' ? dispose : undefined
  }
  if (typeof ctx.reflect?.provide === 'function') {
    const dispose = ctx.reflect.provide('lanBrowser', service)
    return typeof dispose === 'function' ? dispose : undefined
  }
  throw new Error('dsh-lan-browser: no context facade exposes provide()')
}
