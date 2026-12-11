import type { BrowserBus } from './bus.ts'
import type { Config } from './index.ts'
import type { PollResult, ReportPayload } from './protocol.ts'
import { devtoolsUrl, listTargets, matchTarget, probeDebugPort } from './cdp.ts'
import { spawn } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Exact descriptor key read by `remoteMethods()` in the Typert protocol. */
const REMOTE_METHOD_DESCRIPTOR = '@deepseek-ai/dsh-typert-protocol/remote-methods'

/** Result of a DevTools request from the Web UI. */
export interface DevtoolsReply {
  ok: boolean
  url?: string
  port?: number
  error?: string
  /** Exact command a user can run to relaunch DSH with the debug port. */
  command?: string
}

/**
 * Build the SRC-discoverable Remote service. The Gateway reads `typertRemote`
 * off the live service and the marker off its class prototype, so this object
 * stays dependency-free and works without a code generator.
 */
export function createRemoteService(bus: BrowserBus, config: Config): object {
  const port = config.debugPort
  const command = `"${process.execPath}" --remote-debugging-port=${String(port)}`

  const proto = {
    /** Hold one long-poll until the bus has a command, the caller aborts, or the hold elapses. */
    async poll(signal: AbortSignal): Promise<PollResult> {
      return bus.poll(signal)
    },
    /** Resolve one previously delivered command. */
    report(payload: ReportPayload): { ok: true } {
      return bus.report(payload)
    },
    /** Resolve the DevTools frontend URL for one tab by URL/title. */
    async devtools(payload: { url?: string; title?: string }): Promise<DevtoolsReply> {
      if (!(await probeDebugPort(port))) return { ok: false, error: 'CDP_UNAVAILABLE', port, command }
      const targets = await listTargets(port)
      const target = matchTarget(targets, typeof payload.url === 'string' ? payload.url : '', typeof payload.title === 'string' ? payload.title : '')
      if (target === undefined) return { ok: false, error: 'TARGET_NOT_FOUND', port, command }
      return { ok: true, url: devtoolsUrl(port, target), port }
    },
    /**
     * Relaunch DSH with the debug port and quit the current instance. A helper
     * process created outside this process tree waits for the app to exit and
     * starts it again with the original command line plus the port switch.
     */
    async restartDebug(): Promise<{ ok: boolean; error?: string }> {
      return restartWithDebug(port)
    },
    /** Diagnostic round trip: enqueue a `tabs` command and wait for the Client report. */
    async selfTest(): Promise<{ ok: boolean; value?: unknown; error?: string }> {
      try {
        const value = await bus.request('self-test', 'tabs', {}, 5000, new AbortController().signal)
        return { ok: true, value }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
  }

  Object.defineProperty(proto, REMOTE_METHOD_DESCRIPTOR, {
    configurable: true,
    value: Object.freeze({
      version: 1,
      methods: Object.freeze([
        { method: 'poll', invocation: { kind: 'direct' } },
        { method: 'report', invocation: { kind: 'direct' } },
        { method: 'devtools', invocation: { kind: 'direct' } },
        { method: 'restartDebug', invocation: { kind: 'direct' } },
        { method: 'selfTest', invocation: { kind: 'direct' } },
      ]),
    }),
  })

  const service = Object.create(proto) as Record<string, unknown>
  service.typertRemote = Object.freeze({
    service,
    serviceKey: 'lanBrowser',
    namespace: 'lanBrowser',
  })
  return service
}

/** Quote one PowerShell single-quoted literal. */
function quote(value: string): string {
  return `'${value.replace(/'/gu, "''")}'`
}

/**
 * Windows-only relaunch helper. The intermediate PowerShell creates the waiter
 * through WMI so it is not part of the app's process tree and survives the quit.
 */
function restartWithDebug(port: number): { ok: boolean; error?: string } {
  if (process.platform !== 'win32') return { ok: false, error: 'RESTART_UNSUPPORTED' }
  const exe = process.execPath
  if (!existsSync(exe)) return { ok: false, error: 'EXE_NOT_FOUND' }
  const parent = process.ppid
  if (parent <= 0) return { ok: false, error: 'PARENT_NOT_FOUND' }

  const stamp = String(Date.now())
  const restartScript = join(tmpdir(), `dsh-lan-browser-restart-${stamp}.ps1`)
  const launcherScript = join(tmpdir(), `dsh-lan-browser-launch-${stamp}.ps1`)
  const home = process.env.DSH_HOME?.trim()

  const restart = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    // The Host runs with ELECTRON_RUN_AS_NODE=1; the relaunched app must not inherit it.
    '$env:ELECTRON_RUN_AS_NODE = $null',
    ...(home === undefined || home === '' ? [] : [`$env:DSH_HOME = ${quote(home)}`]),
    `$main = Get-CimInstance Win32_Process -Filter "ProcessId=${String(parent)}"`,
    `Wait-Process -Id ${String(parent)} -Timeout 90`,
    'Start-Sleep -Milliseconds 1500',
    `$exe = ${quote(exe)}`,
    "$extra = ''",
    `if ($main -and $main.CommandLine) { $extra = $main.CommandLine -replace '^\\s*"[^"]+"\\s*', '' }`,
    "$extra = ($extra -replace '--remote-debugging-port=\\S+', '').Trim()",
    `$arguments = if ($extra) { $extra + ' --remote-debugging-port=${String(port)}' } else { '--remote-debugging-port=${String(port)}' }`,
    '$psi = New-Object System.Diagnostics.ProcessStartInfo',
    '$psi.FileName = $exe',
    '$psi.Arguments = $arguments',
    '$psi.UseShellExecute = $true',
    '$psi.WorkingDirectory = Split-Path -Parent $exe',
    '[System.Diagnostics.Process]::Start($psi) | Out-Null',
  ].join('\r\n')
  writeFileSync(restartScript, restart, 'utf8')

  const launcher = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$command = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${restartScript}"'`,
    'Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $command } | Out-Null',
  ].join('\r\n')
  writeFileSync(launcherScript, launcher, 'utf8')

  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  try {
    // Not detached: the launcher only needs to create the WMI process, which
    // lives outside this app's process tree and survives the quit.
    const child = spawn(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', launcherScript], {
      stdio: 'ignore',
      windowsHide: true,
    })
    child.unref()
  } catch (error) {
    return { ok: false, error: `LAUNCH_FAILED: ${error instanceof Error ? error.message : String(error)}` }
  }

  setTimeout(() => {
    try {
      process.kill(parent)
    } catch {
      // The helper still relaunches after the app exits on its own.
    }
  }, 6000)

  return { ok: true }
}
