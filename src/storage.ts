import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Config } from './index.ts'
import { ToolError } from './errors.ts'

/** DSH home used for plugin-owned runtime files. */
export function dshHome(): string {
  const configured = process.env.DSH_HOME?.trim()
  return configured !== undefined && configured !== '' ? configured : join(homedir(), '.dsh')
}

/** Directory screenshots are written to. */
export function screenshotDir(config: Config): string {
  return config.screenshotDir.trim() !== '' ? config.screenshotDir : join(dshHome(), 'lan-browser', 'shots')
}

export interface SavedScreenshot {
  path: string
  bytes: number
}

/** Persist one `data:` image and return its absolute path. */
export async function saveScreenshot(config: Config, dataUrl: string): Promise<SavedScreenshot> {
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/u.exec(dataUrl)
  if (match === null) throw new ToolError('SCREENSHOT_INVALID', 'capturePage returned an unsupported data URL')
  const bytes = Buffer.from(match[2] ?? '', 'base64')
  if (bytes.byteLength === 0) throw new ToolError('SCREENSHOT_INVALID', 'capturePage returned an empty image')
  const directory = screenshotDir(config)
  await mkdir(directory, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
  const path = join(directory, `shot-${stamp}-${randomUUID().slice(0, 8)}.${match[1] ?? 'png'}`)
  await writeFile(path, bytes)
  return { path, bytes: bytes.byteLength }
}
