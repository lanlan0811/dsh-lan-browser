/** Workspace list surface exposed by the workspace controller client service. */
export interface WorkspaceListSource {
  getSnapshot(): {
    phase: 'pending' | 'ready'
    items: readonly { path: string; sessionIds: readonly string[] }[]
  }
  subscribe(listener: () => void): () => void
}

/**
 * Storage account for one session, matching the built-in browser semantics:
 * `cwd:<path>` for a session inside a workspace, `session:<id>` otherwise.
 */
export async function resolveWorkspaceKey(
  source: WorkspaceListSource,
  sessionId: string,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted()
  const ready = (): boolean => source.getSnapshot().phase === 'ready'
  if (!ready()) {
    await new Promise<void>((resolve, reject) => {
      const stop = source.subscribe(() => {
        if (ready()) {
          stop()
          signal.removeEventListener('abort', onAbort)
          resolve()
        }
      })
      const onAbort = (): void => {
        stop()
        reject(signal.reason instanceof Error ? signal.reason : new Error('workspace lookup aborted'))
      }
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }
  signal.throwIfAborted()
  const workspace = source.getSnapshot().items.find(item => item.sessionIds.includes(sessionId))
  return workspace === undefined ? `session:${sessionId}` : `cwd:${workspace.path}`
}
