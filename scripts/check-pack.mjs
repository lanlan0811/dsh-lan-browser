import { spawnSync } from 'node:child_process'

const windows = process.platform === 'win32'
const command = windows ? (process.env.ComSpec ?? 'cmd.exe') : 'npm'
const args = windows ? ['/d', '/s', '/c', 'npm pack --dry-run --json'] : ['pack', '--dry-run', '--json']
const result = spawnSync(command, args, { encoding: 'utf8' })

if (result.status !== 0) {
  console.error(result.stderr)
  process.exit(result.status ?? 1)
}

const parsed = JSON.parse(result.stdout)
const files = parsed[0]?.files.map(entry => entry.path) ?? []
const maps = files.filter(path => path.endsWith('.map'))
const required = ['lib/index.js', 'lib/client.js', 'cordis.patch.yml', 'README.md', 'LICENSE']
const missing = required.filter(path => !files.includes(path))

if (maps.length > 0) {
  console.error(`[check-pack] packed source maps are not allowed: ${maps.join(', ')}`)
  process.exit(1)
}
if (missing.length > 0) {
  console.error(`[check-pack] missing required files: ${missing.join(', ')}`)
  process.exit(1)
}

console.log(`[check-pack] ok — ${files.length} files, no source maps`)
