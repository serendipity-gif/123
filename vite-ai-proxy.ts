import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'

const PROXY_PATH = '/api/ai/chat'
const MAX_BODY_BYTES = 1_000_000

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function providerUrl(raw: string): URL | null {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url
  } catch {
    return null
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(payload))
}

async function forwardAnalysis(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'method' })
    return
  }

  const target = providerUrl(String(req.headers['x-ai-target-url'] || ''))
  if (!target) {
    sendJson(res, 400, { error: 'target' })
    return
  }

  const timeoutHeader = Number(req.headers['x-ai-timeout-ms'] || 30000)
  const timeoutMs = Number.isFinite(timeoutHeader) ? Math.min(Math.max(timeoutHeader, 1000), 180000) : 30000
  const authorization = String(req.headers.authorization || '')

  let body: Buffer
  try {
    body = await readBody(req)
  } catch {
    sendJson(res, 413, { error: 'body' })
    return
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const upstream = await fetch(target, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body,
      signal: controller.signal,
      redirect: 'manual',
    })
    const text = await upstream.text()
    res.statusCode = upstream.status
    const contentType = upstream.headers.get('content-type')
    if (contentType) res.setHeader('Content-Type', contentType)
    res.end(text)
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'AbortError'
    sendJson(res, timedOut ? 504 : 502, { error: timedOut ? 'timeout' : 'upstream' })
  } finally {
    clearTimeout(timer)
  }
}

function attach(middlewares: { use: (handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void }) {
  middlewares.use((req, res, next) => {
    const path = req.url?.split('?')[0]
    if (path !== PROXY_PATH) {
      next()
      return
    }
    void forwardAnalysis(req, res)
  })
}

export function aiAnalysisProxy(): Plugin {
  return {
    name: 'ai-analysis-proxy',
    configureServer(server) {
      attach(server.middlewares)
    },
    configurePreviewServer(server) {
      attach(server.middlewares)
    },
  }
}
