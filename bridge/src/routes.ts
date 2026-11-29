import type { IncomingMessage, ServerResponse } from 'node:http'
import QRCode from 'qrcode'
import type { HubInfoResponse, PermissionMode } from '@agy-go/protocol'
import type { AuthManager } from './auth.js'
import { HUB_VERSION, getHostName, getLanUrls } from './config.js'
import { discoverAgy } from './agyAcp.js'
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
}

export function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  })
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

  if (path === '/health') {
    sendJson(res, 200, { ok: true, version: HUB_VERSION, hostName: getHostName() })
    return true
  }
  if (path === '/api/pair/claim' && method === 'POST') {
    const body = await readBody<{ pairSecret?: string; name?: string; platform?: 'android' | 'web' | 'desktop' }>(req)
    const claimed = body.pairSecret
      ? ctx.auth.claimPairing(body.pairSecret, body.name || 'Android 设备', body.platform || 'android')
      : null
    if (!claimed) { sendJson(res, 401, { error: '配对码无效或已过期' }); return true }
    sendJson(res, 200, { ...claimed, hostName: getHostName() })
    return true
  }
  if (!ctx.auth.isAuthorized(req, url)) {
    sendJson(res, 401, { error: '未授权访问，请先扫码配对或填写正确令牌' })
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
    }
    sendJson(res, 200, info)
    return true
  }
  return handleProtectedRoutes(req, res, url, ctx, readBody)
}

async function handleProtectedRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: RouteContext,
  readBodyFn: <T = Record<string, unknown>>(r: IncomingMessage) => Promise<T>,
): Promise<boolean> {
  const path = url.pathname
  const method = req.method || 'GET'

  if (path === '/api/pair/offer' && method === 'POST') {
    const lanUrl = getLanUrls(ctx.port)[0] || `http://127.0.0.1:${ctx.port}`
    const offer = ctx.auth.createPairingOffer(lanUrl, ctx.tunnel.url, getHostName())
    const qrDataUrl = await QRCode.toDataURL(offer.qrPayload, { margin: 1, width: 260 })
    sendJson(res, 200, { ...offer, qrDataUrl, lanToken: ctx.auth.getLanToken() })
    return true
  }
  if (path === '/api/devices' && method === 'GET') {
    sendJson(res, 200, { devices: ctx.auth.listDevices(), lanToken: ctx.auth.getLanToken() })
    return true
  }
  if (path.startsWith('/api/devices/') && method === 'DELETE') {
    const id = decodeURIComponent(path.slice('/api/devices/'.length))
    sendJson(res, 200, { ok: ctx.auth.revokeDevice(id) })
    return true
  }
  if (path === '/api/tunnel/start' && method === 'POST') {
    const body = await readBodyFn<{ token?: string }>(req)
    sendJson(res, 200, await ctx.tunnel.start(ctx.port, body.token))
    return true
  }
  if (path === '/api/tunnel/stop' && method === 'POST') {
    await ctx.tunnel.stop()
    sendJson(res, 200, { status: 'off', url: null })
    return true
  }
  if (path === '/api/push/register' && method === 'PUT') {
    const body = await readBodyFn<{ pullToken?: string }>(req)
    if (!body.pullToken) { sendJson(res, 400, { error: 'missing pullToken' }); return true }
    ctx.push.register(body.pullToken)
    sendJson(res, 200, { ok: true })
    return true
  }
  if (path === '/api/push/pull' && method === 'POST') {
    const body = await readBodyFn<{ pullToken?: string; ackIds?: string[] }>(req)
    if (!body.pullToken) { sendJson(res, 400, { error: 'missing pullToken' }); return true }
    const list = await ctx.push.pull(body.pullToken, body.ackIds)
    if (list === null) { sendJson(res, 404, { error: 'NO_REGISTRATION' }); return true }
    sendJson(res, 200, { notifications: list })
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
    sendJson(res, 200, { ok: true })
    return true
  }
  return handleSessionAndMirrorRoutes(req, res, url, ctx, readBodyFn)
}

async function handleSessionAndMirrorRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: RouteContext,
  readBodyFn: <T = Record<string, unknown>>(r: IncomingMessage) => Promise<T>,
): Promise<boolean> {
  const path = url.pathname
  const method = req.method || 'GET'

  if (path === '/api/projects' && method === 'GET') {
    const projects = ctx.hub.store.listProjects()
    const enriched = await Promise.all(
      projects.map(async (p) => {
        const g = await getGitSummary(p.path).catch(() => ({ isGit: false, branch: null }))
        return { ...p, isGit: g.isGit, branch: g.branch }
      }),
    )
    sendJson(res, 200, { projects: enriched })
    return true
  }
  if (path === '/api/fs/list' && method === 'GET') {
    const dir = url.searchParams.get('path') || undefined
    sendJson(res, 200, await listDirectory(dir))
    return true
  }
  if (path === '/api/sessions' && method === 'GET') {
    const cwd = url.searchParams.get('cwd') || undefined
    sendJson(res, 200, { sessions: ctx.hub.store.list(cwd) })
    return true
  }
  if (path === '/api/sessions' && method === 'POST') {
    const body = await readBodyFn<{ cwd?: string; title?: string; model?: string; effort?: string; permissionMode?: PermissionMode; initialPrompt?: string; source?: 'pc' | 'mobile' }>(req)
    const session = ctx.hub.createSession(body)
    if (body.initialPrompt?.trim()) {
      void ctx.hub.sendMessage(session.id, body.initialPrompt.trim(), { source: body.source || 'mobile' })
    }
    sendJson(res, 201, { session })
    return true
  }
  const sessionMatch = path.match(/^\/api\/sessions\/([^/]+)(?:\/(.+))?$/)
  if (sessionMatch) {
    const sid = decodeURIComponent(sessionMatch[1]!)
    const sub = sessionMatch[2] || ''
    const summary = ctx.hub.store.get(sid)
    if (!summary) { sendJson(res, 404, { error: '会话不存在' }); return true }
    if (!sub && method === 'GET') {
      const afterSeq = Number(url.searchParams.get('afterSeq') || 0)
      sendJson(res, 200, { session: summary, events: ctx.hub.getEvents(sid, afterSeq) })
      return true
    }
    if (!sub && method === 'DELETE') {
      sendJson(res, 200, { ok: await ctx.hub.deleteSession(sid) })
      return true
    }
    if (sub === 'changes' && method === 'GET') {
      sendJson(res, 200, await getGitSummary(summary.cwd))
      return true
    }
    if (sub === 'diff' && method === 'GET') {
      const file = url.searchParams.get('path') || ''
      sendJson(res, 200, { path: file, diff: await getGitFileDiff(summary.cwd, file) })
      return true
    }
  }
  if (path === '/api/official/conversations' && method === 'GET') {
    const limit = Number(url.searchParams.get('limit') || 40)
    sendJson(res, 200, { conversations: await ctx.mirror.listConversations(limit) })
    return true
  }
  if (path === '/api/official/conversations' && method === 'POST') {
    const body = await readBodyFn<{ prompt?: string; title?: string }>(req)
    if (!body.prompt?.trim()) { sendJson(res, 400, { error: 'prompt required' }); return true }
    sendJson(res, 200, await ctx.mirror.createDesktopConversation(body.prompt.trim(), body.title))
    return true
  }
  const officialMatch = path.match(/^\/api\/official\/conversations\/([^/]+)\/([^/]+)(?:\/(handoff))?$/)
  if (officialMatch) {
    const source = officialMatch[1] === 'agy-cli' ? 'agy-cli' : 'antigravity-2.0'
    const cid = decodeURIComponent(officialMatch[2]!)
    if (officialMatch[3] === 'handoff' && method === 'POST') {
      const body = await readBodyFn<{ cwd?: string }>(req)
      const prompt = await ctx.mirror.buildHandoffPrompt(cid, source)
      if (!prompt) { sendJson(res, 404, { error: '无法读取官方对话内容' }); return true }
      const detail = await ctx.mirror.getTranscript(cid, source)
      const session = ctx.hub.createSession({ cwd: body.cwd, title: `接力 · ${detail?.summary.title || '官方对话'}` })
      void ctx.hub.sendMessage(session.id, prompt, { source: 'mobile' })
      sendJson(res, 201, { session })
      return true
    }
    const detail = await ctx.mirror.getTranscript(cid, source)
    if (!detail) { sendJson(res, 404, { error: '未找到该官方对话' }); return true }
    sendJson(res, 200, detail)
    return true
  }
  return false
}
