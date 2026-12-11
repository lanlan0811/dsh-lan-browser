import { mkdir, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'

const ID = 'dsh-lan-browser'

await mkdir('lib', { recursive: true })

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  outfile: 'lib/index.js',
  sourcemap: false,
  legalComments: 'none',
  external: ['node:*'],
  logLevel: 'warning',
})

const client = await build({
  entryPoints: ['src/client/index.ts'],
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: 'es2022',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime'],
  sourcemap: false,
  legalComments: 'none',
  write: false,
  logLevel: 'warning',
})

const body = client.outputFiles[0].text
const wrapped = `/* ${ID} client bundle */\nwindow.__ModuleLoader__.load({id:"${ID}",factory:require=>{var module={exports:{}};var exports=module.exports;\n${body}\nreturn module.exports}});\n`
await writeFile('lib/client.js', wrapped)

console.log('[build] lib/index.js + lib/client.js')
