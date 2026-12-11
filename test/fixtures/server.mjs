import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const port = Number(process.env.FIXTURE_PORT ?? 8899)
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${String(port)}`)
  if (url.pathname === '/api/data') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ message: 'fixture ready', items: [1, 2, 3] }))
    return
  }
  const pathname = url.pathname === '/' ? '/page.html' : url.pathname
  const target = normalize(join(root, pathname))
  if (!target.startsWith(root)) {
    response.writeHead(403)
    response.end('forbidden')
    return
  }
  try {
    const body = await readFile(target)
    response.writeHead(200, { 'content-type': types[extname(target)] ?? 'application/octet-stream' })
    response.end(body)
  } catch {
    response.writeHead(404)
    response.end('not found')
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`fixture server listening on http://127.0.0.1:${String(port)}`)
})
