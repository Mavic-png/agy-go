import { createServer, type Server, type ServerResponse } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import type { WsClientMessage, WsServerMessage } from '@agy-go/protocol'
import { AuthManager, resolveAllowedCorsOrigin } from './auth.js'
import { resolveWebDistDir } from './config.js'
import { Agy20Mirror } from './agy20Mirror.js'
import { PushQueueManager } from './pushQueue.js'
import { SessionHub } from './sessionHub.js'
import { TunnelManager } from './tunnel.js'
import { sendJson } from './routes.js'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

function sendWs(ws: WebSocket, msg: WsServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg))
}

export interface HubServerHandle {
  server: Server
  port: number
  auth: AuthManager
  hub: SessionHub
  tunnel: TunnelManager
  close(): Promise<void>
}

export async function startHubServer(port: number): Promise<HubServerHandle> {
  const auth = new AuthManager()
  const push = new PushQueueManager()
  const hub = new SessionHub(push)
  const mirror = new Agy20Mirror()
  const tunnel = new TunnelManager()
  const webDist = resolveWebDistDir()
  const globalSockets = new Set<WebSocket>()
  const deviceSockets = new Map<string, Set<WebSocket>>()

  const trackDeviceSocket = (deviceId: string | undefined, ws: WebSocket) => {
    if (!deviceId) return
    let set = deviceSockets.get(deviceId)
    if (!set) { set = new Set(); deviceSockets.set(deviceId, set) }
    set.add(ws)
    ws.on('close', () => {
      set?.delete(ws)
      if (set && set.size === 0) deviceSockets.delete(deviceId)
    })
  }

  const disconnectDevice = (deviceId: string) => {
    const set = deviceSockets.get(deviceId)
    if (set) {
      for (const ws of set) {
        try { ws.close(4001, 'Device revoked') } catch { /* ignore */ }
      }
      deviceSockets.delete(deviceId)
    }
    push.unregisterByDevice(deviceId)
  }

  hub.onGlobalChange(() => {
    for (const ws of globalSockets) sendWs(ws, { type: 'sessions_changed' })
  })

  const server = createServer(async (req, res) => {
    const hasOrigin = typeof req.headers.origin === 'string' && req.headers.origin.length > 0
    const cors = resolveAllowedCorsOrigin(req, tunnel.url)
    if (hasOrigin && !cors) {
      sendJson(res, 403, { error: 'Forbidden Origin' })
      return
    }
    if (req.method === 'OPTIONS') {
      if (cors) {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': cors,
          'Vary': 'Origin',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        })
      } else {
        res.writeHead(403)
      }
      res.end()
      return
    }
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
    const method = (req.method || 'GET').toUpperCase()
    if (
      url.pathname.startsWith('/api/') &&
      (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE')
    ) {
      const ct = (req.headers['content-type'] || '').toLowerCase()
      if (!ct.includes('application/json')) {
        sendJson(res, 415, { error: 'Content-Type must be application/json' }, cors)
        return
      }
    }
    try {
      if (url.pathname === '/health' || url.pathname.startsWith('/api/')) {
        const { handleApiRoute } = await import('./routes.js')
        const handled = await handleApiRoute(req, res, url, { port, auth, hub, mirror, push, tunnel, disconnectDevice })
        if (!handled) sendJson(res, 404, { error: 'Not Found' }, cors)
        return
      }
      serveStatic(url.pathname, webDist, res)
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal Server Error' }, cors)
    }
  })

  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, socket, head) => {
    const hasOrigin = typeof req.headers.origin === 'string' && req.headers.origin.length > 0
    if (hasOrigin && !resolveAllowedCorsOrigin(req, tunnel.url)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
      socket.destroy()
      return
    }
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
    const wsAuth = auth.authorizeWs(req, url)
    if (!wsAuth.ok) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      trackDeviceSocket(wsAuth.deviceId, ws)
      attachWs(ws, url, hub, globalSockets)
    })
  })

  const bindHost = process.env.AGY_GO_BIND?.trim() || '0.0.0.0'
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(port, bindHost, () => resolveListen())
  })

  return {
    server,
    port,
    auth,
    hub,
    tunnel,
    async close() {
      await tunnel.stop()
      await hub.shutdown()
      wss.close()
      await new Promise<void>((r) => server.close(() => r()))
    },
  }
}

function serveStatic(pathname: string, distDir: string, res: ServerResponse): void {
  const safePath = pathname === '/' ? '/index.html' : pathname
  let target = resolve(distDir, `.${safePath}`)
  if (!target.startsWith(resolve(distDir))) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }
  if (!existsSync(target) || statSync(target).isDirectory()) {
    target = join(distDir, 'index.html')
  }
  if (!existsSync(target)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end('<h1>AGY Go Hub 正在运行</h1><p>请先运行 <code>npm run build:app</code> 构建前端页面。</p>')
    return
  }
  const mime = MIME[extname(target)] || 'application/octet-stream'
  res.writeHead(200, { 'Content-Type': mime })
  res.end(readFileSync(target))
}

function attachWs(
  ws: WebSocket,
  url: URL,
  hub: SessionHub,
  globalSockets: Set<WebSocket>,
): void {
  if (url.pathname === '/ws/global') {
    globalSockets.add(ws)
    ws.on('close', () => globalSockets.delete(ws))
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as WsClientMessage
        if (msg.type === 'ping') sendWs(ws, { type: 'pong', ts: msg.ts })
      } catch { /* ignore */ }
    })
    return
  }

  const m = url.pathname.match(/^\/ws\/([^/]+)$/)
  if (!m) { ws.close(1008, 'Invalid WS path'); return }
  const sid = decodeURIComponent(m[1]!)
  const summary = hub.store.get(sid)
  if (!summary) { ws.close(1008, 'Session not found'); return }

  const afterSeq = Number(url.searchParams.get('afterSeq') || 0)
  sendWs(ws, { type: 'hello', sessionId: sid, latestSeq: hub.getLatestSeq(sid), status: summary.status })
  const history = hub.getEvents(sid, afterSeq)
  if (history.length > 0) sendWs(ws, { type: 'replay', events: history })

  const unsub = hub.subscribe(sid, (envelope) => sendWs(ws, { type: 'event', envelope }))
  ws.on('close', () => unsub())

  ws.on('message', async (raw) => {
    let msg: WsClientMessage
    try { msg = JSON.parse(raw.toString()) as WsClientMessage } catch { return }
    try {
      if (msg.type === 'ping') {
        sendWs(ws, { type: 'pong', ts: msg.ts })
      } else if (msg.type === 'sync') {
        const events = hub.getEvents(sid, msg.afterSeq || 0)
        sendWs(ws, { type: 'replay', events })
      } else if (msg.type === 'send_message') {
        await hub.sendMessage(sid, msg.text, { images: msg.images, placement: msg.placement, source: msg.source })
      } else if (msg.type === 'cancel') {
        hub.cancel(sid, msg.dropQueued ?? true)
      } else if (msg.type === 'permission_response') {
        hub.respondPermission(sid, msg.requestId, msg.optionId, msg.cancelled)
      } else if (msg.type === 'question_response') {
        hub.respondQuestion(sid, msg.requestId, msg.answers, msg.cancelled)
      } else if (msg.type === 'set_config') {
        await hub.setConfig(sid, { model: msg.model, effort: msg.effort, permissionMode: msg.permissionMode })
      }
    } catch (err) {
      sendWs(ws, { type: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  })
}
