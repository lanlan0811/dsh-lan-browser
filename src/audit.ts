import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Config } from './index.ts'
import { dshHome } from './storage.ts'

export interface AuditRecord {
  ts: string
  sessionId: string
  tool: string
  ok: boolean
  code?: string
  durationMs: number
  argsDigest: string
}

/** Append one JSONL audit row; failures never break the tool call. */
export async function appendAudit(config: Config, record: AuditRecord): Promise<void> {
  if (!config.audit) return
  try {
    const directory = config.auditDir.trim() !== '' ? config.auditDir : join(dshHome(), 'lan-browser', 'audit')
    await mkdir(directory, { recursive: true })
    const day = record.ts.slice(0, 10)
    await appendFile(join(directory, `${day}.jsonl`), `${JSON.stringify(record)}\n`, 'utf8')
  } catch {
    // Audit is best-effort; the tool result is authoritative.
  }
}

/** Stable compact digest of tool arguments for audit rows. */
export function digest(args: unknown): string {
  try {
    const text = JSON.stringify(args)
    return text.length > 500 ? `${text.slice(0, 500)}…` : text
  } catch {
    return '[unserializable]'
  }
}
