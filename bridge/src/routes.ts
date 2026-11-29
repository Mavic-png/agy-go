import type { IncomingMessage, ServerResponse } from 'node:http'
import QRCode from 'qrcode'
import type { HubInfoResponse, PermissionMode } from '@agy-go/protocol'
import type { AuthManager } from './auth.js'
import { resolveAllowedCorsOrigin } from './auth.js'
import { HUB_VERSION, getHostName, getLanUrls } from './config.js'
import { discoverAgy, isBypassPermissionsAllowed } from './agyAcp.js'
import type { Agy20Mirror } from './agy20Mirror.js'
import type { PushQueueManager } from './pushQueue.js'
import type { SessionHub } from './sessionHub.js'
import type { TunnelManager } from './tunnel.js'
import { getGitFileDiff, getGitSummary, listDirectory } from './workspaceApi.js'

export interface RouteContext {
  port: number
  auth: AuthManager
  hub: SessionHub
  mirror: Agy20Mirror
  push: PushQueueManager
  tunnel: TunnelManager
  disconnectDevice?: (deviceId: string) => void
}

export function sendJson(
  res: ServerResponse,
  status: number,
  data: unknown,
  corsOrigin?: string | null,
): void {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  }
  if (corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsOrigin
    headers['Vary'] = 'Origin'
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type'
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
  }
  res.writeHead(status, headers)
  res.end(JSON.stringify(data))
}

async function readBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    const b = Buffer.isBuffer(c) ? c : Buffer.from(c)
    size += b.length
    if (size > 16 * 1024 * 1024) throw new Error('Body too large')
    chunks.push(b)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  return (text ? JSON.parse(text) : {}) as T
}

export async function handleApiRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: RouteContext,
): Promise<boolean> {
  const path = url.pathname
  const method = req.method || 'GET'
  const cors = resolveAllowedCorsOrigin(req, ctx.tunnel.url)
  const reply = (status: number, data: unknown) => sendJson(res, status, data, cors)

  if (path === '/health') {
    reply(200, { ok: true, version: HUB_VERSION, hostName: getHostName() })
    return true
  }
  if (path === '/api/pair/claim' && method === 'POST') {
    const body = await readBody<{ pairSecret?: string; name?: string; platform?: 'android' | 'web' | 'desktop' }>(req)
    const claimed = body.pairSecret
      ? ctx.auth.claimPairing(body.pairSecret, body.name || 'Android 设备', body.platform || 'android', false)
      : null
    if (!claimed) { reply(401, { error: '配对码无效或已过期' }); return true }
    reply(200, { ...claimed, hostName: getHostName() })
    return true
  }
  if (path === '/api/pair/check' && method === 'GET') {
    const status = ctx.auth.checkDeviceApproval(ctx.auth.extractToken(req))
    reply(200, status)
    return true
  }
  const authInfo = ctx.auth.authorizeRequest(req)
  if (!authInfo.ok) {
    reply(401, { error: '未授权访问，请先扫码配对并在电脑端批准' })
    return true
  }
  if (path === '/api/ws-ticket' && method === 'POST') {
    reply(200, ctx.auth.issueWsTicket(authInfo.deviceId))
    return true
  }
  if (path === '/api/info' && method === 'GET') {
    const force = url.searchParams.get('refresh') === '1'
    const agy = await discoverAgy(force)
    const info: HubInfoResponse = {
      hostName: getHostName(),
      version: HUB_VERSION,
      port: ctx.port,
      lanUrls: getLanUrls(ctx.port),
      tunnelUrl: ctx.tunnel.url,
      tunnelStatus: ctx.tunnel.status,
      tunnelError: ctx.tunnel.error,
      agy,
      conversationServiceAvailable: ctx.mirror.isConversationServiceAvailable(),
      allowBypassPermissions: isBypassPermissionsAllowed(),
    }
    reply(200, info)
    return true
  }
  return handleProtectedRoutes(req, res, url, ctx, readBody, cors, authInfo.deviceId)
}

async function handleProtectedRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: RouteContext,
  readBodyFn: <T = Record<string, unknown>>(r: IncomingMessage) => Promise<T>,
  cors: string | null,
  deviceId?: string,
): Promise<boolean> {
  const path = url.pathname
  const method = req.method || 'GET'
  const reply = (status: number, data: unknown) => sendJson(res, status, data, cors)
  const requireLocal = () => {
    if (!ctx.auth.isDirectLoopback(req)) {
      reply(403, { error: '此管理操作仅限电脑本机执行' })
      return false
    }
    return true
  }

  if (path === '/api/pair/offer' && method === 'POST') {
    if (!requireLocal()) return true
    const lanUrls = getLanUrls(ctx.port)
    const lanUrl = lanUrls[0] || `http://127.0.0.1:${ctx.port}`
    const offer = ctx.auth.createPairingOffer(lanUrl, ctx.tunnel.url, getHostName(), lanUrls.slice(1, 4))
    const qrDataUrl = await QRCode.toDataURL(offer.qrPayload, { margin: 1, width: 260 })
    reply(200, { ...offer, qrDataUrl, lanToken: ctx.auth.getLanToken() })
    return true
  }
  if (path === '/api/devices' && method === 'GET') {
    if (!requireLocal()) return true
    reply(200, { devices: ctx.auth.listDevices(), lanToken: ctx.auth.getLanToken() })
    return true
  }
  const approveMatch = path.match(/^\/api\/devices\/([^/]+)\/approve$/)
  if (approveMatch && method === 'POST') {
    if (!requireLocal()) return true
    const id = decodeURIComponent(approveMatch[1]!)
    reply(200, { ok: ctx.auth.approveDevice(id) })
    return true
  }
  if (path.startsWith('/api/devices/') && method === 'DELETE') {
    if (!requireLocal()) return true
    const id = decodeURIComponent(path.slice('/api/devices/'.length))
    const ok = ctx.auth.revokeDevice(id)
    if (ok) ctx.disconnectDevice?.(id)
    reply(200, { ok })
    return true
  }
  if (path === '/api/tunnel/start' && method === 'POST') {
    if (!requireLocal()) return true
    const body = await readBodyFn<{ token?: string; publicUrl?: string }>(req)
    reply(200, await ctx.tunnel.start(ctx.port, body.token, body.publicUrl))
    return true
  }
  if (path === '/api/tunnel/stop' && method === 'POST') {
    if (!requireLocal()) return true
    await ctx.tunnel.stop()
    reply(200, { status: 'off', url: null })
    return true
  }
  if (path === '/api/push/register' && method === 'PUT') {
    const body = await readBodyFn<{ pullToken?: string }>(req)
    if (!body.pullToken) { reply(400, { error: 'missing pullToken' }); return true }
    ctx.push.register(body.pullToken, deviceId)
    reply(200, { ok: true })
    return true
  }
  if (path === '/api/push/pull' && method === 'POST') {
    const body = await readBodyFn<{ pullToken?: string; ackIds?: string[] }>(req)
    if (!body.pullToken) { reply(400, { error: 'missing pullToken' }); return true }
    const list = await ctx.push.pull(body.pullToken, body.ackIds)
    if (list === null) { reply(404, { error: 'NO_REGISTRATION' }); return true }
    reply(200, { notifications: list })
    return true
  }
  if (path === '/api/push/test' && method === 'POST') {
    ctx.push.broadcast({
      sessionId: 'test',
      kind: 'completed',
      channelId: 'agy-decisions',
      title: 'AGY Go 测试通知',
      body: '电脑端与安卓值守服务通信正常！',
    })
    reply(200, { ok: true })
    return true
  }
  return handleSessionAndMirrorRoutes(req, res, url, ctx, readBodyFn, cors)
}

async function handleSessionAndMirrorRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: RouteContext,
  readBodyFn: <T = Record<string, unknown>>(r: IncomingMessage) => Promise<T>,
  cors: string | null,
): Promise<boolean> {
  const path = url.pathname
  const method = req.method || 'GET'
  const send = (status: number, data: unknown) => sendJson(res, status, data, cors)

  if (path === '/api/projects' && method === 'GET') {
    const projects = ctx.hub.store.listProjects()
    const enriched = await Promise.all(
      projects.map(async (p) => {
        const g = await getGitSummary(p.path).catch(() => ({ isGit: false, branch: null }))
        return { ...p, isGit: g.isGit, branch: g.branch }
      }),
    )
    send(200, { projects: enriched })
    return true
  }
  if (path === '/api/fs/list' && method === 'GET') {
    const dir = url.searchParams.get('path') || undefined
    try {
      send(200, await listDirectory(dir))
    } catch (err) {
      send(403, { error: err instanceof Error ? err.message : '禁止访问该目录' })
    }
    return true
  }
  if (path === '/api/sessions' && method === 'GET') {
    const cwd = url.searchParams.get('cwd') || undefined
    send(200, { sessions: ctx.hub.store.list(cwd) })
    return true
  }
  if (path === '/api/sessions' && method === 'POST') {
    const body = await readBodyFn<{ cwd?: string; title?: string; model?: string; effort?: string; permissionMode?: PermissionMode; initialPrompt?: string; source?: 'pc' | 'mobile' }>(req)
    try {
      const session = ctx.hub.createSession(body)
      if (body.initialPrompt?.trim()) {
        void ctx.hub.sendMessage(session.id, body.initialPrompt.trim(), { source: body.source || 'mobile' })
      }
      send(201, { session })
    } catch (err) {
      send(403, { error: err instanceof Error ? err.message : '无法创建会话' })
    }
    return true
  }
  const sessionMatch = path.match(/^\/api\/sessions\/([^/]+)(?:\/(.+))?$/)
  if (sessionMatch) {
    const sid = decodeURIComponent(sessionMatch[1]!)
    const sub = sessionMatch[2] || ''
    const summary = ctx.hub.store.get(sid)
    if (!summary) { send(404, { error: '会话不存在' }); return true }
    if (!sub && method === 'GET') {
      const afterSeq = Number(url.searchParams.get('afterSeq') || 0)
      send(200, { session: summary, events: ctx.hub.getEvents(sid, afterSeq) })
      return true
    }
    if (!sub && method === 'PATCH') {
      const body = await readBodyFn<{ title?: string }>(req)
      const updated = body.title ? ctx.hub.renameSession(sid, body.title) : null
      if (!updated) { send(400, { error: '标题不能为空' }); return true }
      send(200, { session: updated })
      return true
    }
    if (!sub && method === 'DELETE') {
      send(200, { ok: await ctx.hub.deleteSession(sid) })
      return true
    }
    if (sub === 'changes' && method === 'GET') {
      send(200, await getGitSummary(summary.cwd))
      return true
    }
    if (sub === 'diff' && method === 'GET') {
      const file = url.searchParams.get('path') || ''
      send(200, { path: file, diff: await getGitFileDiff(summary.cwd, file) })
      return true
    }
  }
  if (path === '/api/official/conversations' && method === 'GET') {
    const limit = Number(url.searchParams.get('limit') || 40)
    send(200, { conversations: await ctx.mirror.listConversations(limit) })
    return true
  }
  if (path === '/api/official/conversations' && method === 'POST') {
    const body = await readBodyFn<{ prompt?: string; title?: string }>(req)
    if (!body.prompt?.trim()) { send(400, { error: 'prompt required' }); return true }
    send(200, await ctx.mirror.createDesktopConversation(body.prompt.trim(), body.title))
    return true
  }
  const officialMatch = path.match(/^\/api\/official\/conversations\/([^/]+)\/([^/]+)(?:\/(handoff))?$/)
  if (officialMatch) {
    const source = officialMatch[1] === 'agy-cli' ? 'agy-cli' : 'antigravity-2.0'
    const cid = decodeURIComponent(officialMatch[2]!)
    if (officialMatch[3] === 'handoff' && method === 'POST') {
      const body = await readBodyFn<{ cwd?: string }>(req)
      const prompt = await ctx.mirror.buildHandoffPrompt(cid, source)
      if (!prompt) { send(404, { error: '无法读取官方对话内容' }); return true }
      const detail = await ctx.mirror.getTranscript(cid, source)
      const session = ctx.hub.createSession({
        cwd: body.cwd || detail?.summary.cwdHint,
        title: `接力 · ${detail?.summary.title || '官方对话'}`,
      })
      void ctx.hub.sendMessage(session.id, prompt, { source: 'mobile' })
      send(201, { session })
      return true
    }
    const detail = await ctx.mirror.getTranscript(cid, source)
    if (!detail) { send(404, { error: '未找到该官方对话' }); return true }
    send(200, detail)
    return true
  }
  return false
}
