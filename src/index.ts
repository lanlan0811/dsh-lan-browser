import Schema from '@deepseek-ai/schemastery'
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

/** Register the Host half. */
export function apply(ctx: HostContext, config: Config): void {
  console.info(`[dsh-lan-browser] host loaded (paused=${String(config.paused)})`)

  ctx.tools.register({
    name: 'browser_status',
    description:
      'Report the lan-browser runtime state: transport mode (cdp when the debug port is reachable, otherwise lite), configured debug port, and open browser tabs addressed by tabId.',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          mode: { type: 'string' },
          devtoolsPort: { type: 'number' },
          degraded: { type: 'boolean' },
          tabs: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                url: { type: 'string' },
                title: { type: 'string' },
              },
              required: ['tabId', 'url', 'title'],
              additionalProperties: false,
            },
          },
        },
        required: ['mode', 'devtoolsPort', 'degraded', 'tabs'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    timeoutMs: 5000,
    async execute() {
      return {
        mode: 'lite',
        devtoolsPort: config.debugPort,
        degraded: true,
        tabs: [],
      }
    },
  })
}
