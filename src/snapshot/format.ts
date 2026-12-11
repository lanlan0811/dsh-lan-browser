/** Snapshot rows produced by the guest page helper. */
export interface SnapshotNode {
  ref?: string
  depth: number
  kind: string
  name: string
  rect?: number[]
  value?: string
  checked?: boolean
  disabled?: boolean
}

/** Raw snapshot payload returned by the guest. */
export interface SnapshotData {
  snapshotId: number
  nodes: SnapshotNode[]
  truncated: boolean
  title: string
  url: string
  scrollTop: number
  scrollHeight: number
  viewport: { width: number; height: number }
}

/** Render the snapshot as a compact YAML-ish tree for the model. */
export function formatSnapshot(data: SnapshotData): string {
  const lines: string[] = [
    `# url: ${data.url}`,
    `# title: ${data.title}`,
    `# scroll: ${String(data.scrollTop)}/${String(data.scrollHeight)} viewport ${String(data.viewport.width)}x${String(data.viewport.height)}`,
  ]
  for (const node of data.nodes) {
    const indent = '  '.repeat(Math.min(Math.max(node.depth, 0), 14))
    const ref = node.ref === undefined ? '' : ` [${node.ref}]`
    let line = `${indent}- ${node.kind}${ref} ${JSON.stringify(node.name)}`
    if (node.value !== undefined) line += ` value=${JSON.stringify(node.value)}`
    if (node.checked !== undefined) line += node.checked ? ' checked' : ' unchecked'
    if (node.disabled === true) line += ' disabled'
    if (node.rect !== undefined) line += ` @${node.rect.join(',')}`
    lines.push(line)
  }
  if (data.truncated) lines.push('# truncated: node budget reached')
  return lines.join('\n')
}
