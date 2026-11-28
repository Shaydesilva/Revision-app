// Standalone host for the app (Railway or any Node box).
// Serves the built frontend from ./dist and forwards every /.netlify/functions/*
// call to the existing functions deployment, so the same database and server
// brain are used. Exists because the frontend must be deployable even when the
// primary host cannot run builds.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist')
const UPSTREAM = (process.env.FUNCTIONS_ORIGIN || 'https://revisionappshays.netlify.app').replace(/\/$/, '')
const PORT = process.env.PORT || 3000
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8' }

const proxy = async (req, res) => {
  try {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const headers = {}
    for (const h of ['content-type', 'accept', 'authorization']) if (req.headers[h]) headers[h] = req.headers[h]
    const up = await fetch(UPSTREAM + req.url, {
      method: req.method, headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
      signal: AbortSignal.timeout(60000)
    })
    const out = { 'cache-control': 'no-store' }
    for (const h of ['content-type', 'content-disposition']) { const v = up.headers.get(h); if (v) out[h] = v }
    res.writeHead(up.status, out)
    if (up.body) Readable.fromWeb(up.body).pipe(res); else res.end()
  } catch (e) {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'upstream unreachable' }))
  }
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  if (url.pathname.startsWith('/.netlify/functions/')) return proxy(req, res)
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end() }
  let rel = decodeURIComponent(url.pathname)
  if (rel.includes('..')) { res.writeHead(400); return res.end() }
  let file = path.join(DIST, rel)
  const exists = fs.existsSync(file) && fs.statSync(file).isFile()
  // A missing hashed asset must be an honest 404 — never the HTML shell.
  if (!exists && rel.startsWith('/assets/')) { res.writeHead(404); return res.end('not found') }
  if (!exists) file = path.join(DIST, 'index.html')
  const ext = path.extname(file)
  const immutable = file.includes(path.sep + 'assets' + path.sep)
  res.writeHead(200, {
    'content-type': TYPES[ext] || 'application/octet-stream',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache, max-age=0, must-revalidate'
  })
  if (req.method === 'HEAD') return res.end()
  fs.createReadStream(file).pipe(res)
}).listen(PORT, '0.0.0.0', () => console.log('carioca host on :' + PORT + ' → functions at ' + UPSTREAM))
