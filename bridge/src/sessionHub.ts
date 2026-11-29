import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { homedir } from 'node:os'
import type {
  AgentEvent,
  EventEnvelope,
  ImageAttachment,
  PermissionMode,
  QuestionRequest,
  SessionSummary,
  SubmitPlacement,
} from '@agy-go/protocol'
import { asObj, fromAcpMode, isBypassPermissionsAllowed, openAgyAcp, parseCommands, type AgyAcpClient, type RpcId, type RpcObject } from './agyAcp.js'
import {
  buildElicitationReply,
  extractTextContent,
  parseElicitationRequest,
  parsePermissionRequest,
  parsePlanSteps,
  parseUsageDelta,
} from './acpTranslator.js'
import type { PushQueueManager } from './pushQueue.js'
import { SessionStore } from './sessionStore.js'

export type SessionEventListener = (env: EventEnvelope) => void

interface QueuedInput {
  text: string
  images?: ImageAttachment[]
  source?: 'pc' | 'mobile'
}

interface PendingDecision {
  rpcId: RpcId
  kind: 'permission' | 'question'
  questionReq?: QuestionRequest
}

interface LiveSession {
  id: string
  acp: AgyAcpClient | null
  opening?: Promise<AgyAcpClient>
  seq: number
  turn: number
  running: boolean
  firstChunkMs?: number
  lastChunkMs?: number
  queue: QueuedInput[]
  decisions: Map<string, PendingDecision>
  subscribers: Set<SessionEventListener>
}

export class SessionHub {
  readonly store = new SessionStore()
  private live = new Map<string, LiveSession>()
  private globalListeners = new Set<() => void>()

  constructor(private readonly pushQueue: PushQueueManager) {}

  onGlobalChange(fn: () => void): () => void {
    this.globalListeners.add(fn)
    return () => this.globalListeners.delete(fn)
  }

  private notifyGlobal(): void {
    for (const fn of this.globalListeners) {
      try { fn() } catch { /* ignore */ }
    }
  }

  private getOrCreateLive(id: string): LiveSession {
    let entry = this.live.get(id)
    if (!entry) {
      const existing = this.store.readEvents(id)
      const maxSeq = existing.length > 0 ? existing[existing.length - 1]!.seq : 0
      entry = { id, acp: null, seq: maxSeq, turn: 0, running: false, queue: [], decisions: new Map(), subscribers: new Set() }
      this.live.set(id, entry)
    }
    return entry
  }

  emit(id: string, event: AgentEvent): EventEnvelope {
    const entry = this.getOrCreateLive(id)
    const env: EventEnvelope = { seq: ++entry.seq, ts: new Date().toISOString(), sessionId: id, event }
    this.store.appendEvent(id, env)
    for (const sub of entry.subscribers) {
      try { sub(env) } catch { /* ignore */ }
    }
    return env
  }

  private updateSummary(id: string, patch: Partial<SessionSummary>): void {
    const cur = this.store.get(id)
    if (!cur) return
    this.store.upsert({ ...cur, ...patch, updatedAt: new Date().toISOString() })
    this.notifyGlobal()
  }

  createSession(opts: {
    cwd?: string
    title?: string
    model?: string
    effort?: string
    permissionMode?: PermissionMode
  }): SessionSummary {
    const requestedMode = opts.permissionMode || 'default'
    if (requestedMode === 'bypassPermissions' && !isBypassPermissionsAllowed()) {
      throw new Error('默认禁止跳过审批（bypassPermissions），如需开启请在电脑端设置 AGY_GO_ALLOW_BYPASS=1')
    }
    const id = randomUUID()
    const cwd = opts.cwd?.trim() || homedir()
    const now = new Date().toISOString()
    const summary: SessionSummary = {
      id,
      title: opts.title?.trim() || '新对话',
      cwd,
      projectName: basename(cwd) || cwd,
      status: 'idle',
      model: opts.model,
      effort: opts.effort,
      permissionMode: requestedMode,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      source: 'hub-acp',
    }
    this.store.upsert(summary)
    this.notifyGlobal()
    return summary
  }

  subscribe(id: string, listener: SessionEventListener): () => void {
    const entry = this.getOrCreateLive(id)
    entry.subscribers.add(listener)
    return () => entry.subscribers.delete(listener)
  }

  getEvents(id: string, afterSeq = 0): EventEnvelope[] {
    return this.store.readEvents(id, afterSeq)
  }

  getLatestSeq(id: string): number {
    return this.getOrCreateLive(id).seq
  }

  private async ensureAcp(id: string): Promise<AgyAcpClient> {
    const entry = this.getOrCreateLive(id)
    if (entry.acp?.isOpen) return entry.acp
    if (entry.opening) return entry.opening
    const summary = this.store.get(id)
    if (!summary) throw new Error('会话不存在')

    entry.opening = (async () => {
      const acp = await openAgyAcp({
        cwd: summary.cwd,
        nativeSessionId: summary.nativeSessionId,
        model: summary.model,
        effort: summary.effort,
        permissionMode: summary.permissionMode,
      })
      entry.acp = acp
      this.wireAcpHandlers(id, entry, acp)
      this.updateSummary(id, {
        nativeSessionId: acp.sessionId,
        model: acp.modelId ?? summary.model,
        effort: acp.effort ?? summary.effort,
        permissionMode: acp.permissionMode,
      })
      this.emit(id, {
        type: 'session.ready',
        nativeSessionId: acp.sessionId,
        cwd: summary.cwd,
        title: summary.title,
        model: acp.modelId,
        effort: acp.effort,
        permissionMode: acp.permissionMode,
        version: acp.version,
        capabilities: {
          images: acp.supportsImages,
          thinkingEffort: Boolean(acp.effortConfigId),
          modes: Boolean(acp.modeConfigId),
          resume: acp.supportsResume,
          cancel: true,
          elicitation: true,
          diffReview: true,
        },
      })
      if (acp.availableCommands.length > 0) {
        this.emit(id, { type: 'session.commands', commands: acp.availableCommands })
      }
      return acp
    })().finally(() => {
      entry.opening = undefined
    })
    return entry.opening
  }

  private wireAcpHandlers(id: string, entry: LiveSession, acp: AgyAcpClient): void {
    acp.onClose = () => {
      if (entry.acp === acp) entry.acp = null
      if (entry.running) {
        entry.running = false
        this.updateSummary(id, { status: 'error', pendingDecision: undefined })
      }
    }
    acp.onMessage = (method, params, rpcId) => {
      if (method === 'session/request_permission' && rpcId !== undefined) {
        const req = parsePermissionRequest(String(rpcId), params)
        entry.decisions.set(req.requestId, { rpcId, kind: 'permission' })
        this.emit(id, { type: 'permission.request', request: req })
        this.updateSummary(id, {
          status: 'requires-action',
          pendingDecision: { kind: 'permission', requestId: req.requestId, summary: req.command || req.title },
        })
        this.pushQueue.broadcast({
          sessionId: id,
          requestId: req.requestId,
          kind: 'decision',
          channelId: 'agy-decisions',
          title: '反重力需要审批',
          body: req.command ? `想执行：${req.command.slice(0, 120)}` : req.title,
        })
        return
      }
      if (method === 'elicitation/create' && rpcId !== undefined) {
        const req = parseElicitationRequest(String(rpcId), params)
        if (!req) { acp.reply(rpcId, { action: 'cancel' }); return }
        entry.decisions.set(req.requestId, { rpcId, kind: 'question', questionReq: req })
        this.emit(id, { type: 'question.request', request: req })
        const firstQ = req.questions[0]?.question || req.title || '有新问题等待回答'
        this.updateSummary(id, {
          status: 'requires-action',
          pendingDecision: { kind: 'question', requestId: req.requestId, summary: firstQ },
        })
        this.pushQueue.broadcast({
          sessionId: id,
          requestId: req.requestId,
          kind: 'decision',
          channelId: 'agy-decisions',
          title: '反重力在向你提问',
          body: firstQ.slice(0, 120),
        })
        return
      }
      if (rpcId !== undefined) { acp.reply(rpcId, undefined, -32601); return }
      if (method === 'session/update') this.handleSessionUpdate(id, entry, acp, asObj(params.update))
    }
  }

  private handleSessionUpdate(id: string, entry: LiveSession, acp: AgyAcpClient, u?: RpcObject): void {
    if (!u) return
    const kind = String(u.sessionUpdate || '')
    if (kind === 'available_commands_update') {
      const cmds = parseCommands(u.availableCommands)
      acp.availableCommands = cmds
      this.emit(id, { type: 'session.commands', commands: cmds })
    } else if (kind === 'config_option_update' || kind === 'current_mode_update') {
      if (kind === 'config_option_update') acp.syncConfigOptions(u)
      const mode = kind === 'current_mode_update' ? fromAcpMode(u.currentModeId) : acp.permissionMode
      if (mode && !acp.launchedWithBypass) acp.permissionMode = mode
      this.updateSummary(id, { model: acp.modelId, effort: acp.effort, permissionMode: acp.permissionMode })
      this.emit(id, { type: 'session.config', model: acp.modelId, effort: acp.effort, permissionMode: acp.permissionMode })
    } else if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
      const text = extractTextContent(u.content)
      if (!text) return
      const now = Date.now()
      if (!entry.firstChunkMs) entry.firstChunkMs = now
      entry.lastChunkMs = now
      this.emit(id, { type: kind === 'agent_message_chunk' ? 'assistant.text.delta' : 'assistant.thinking.delta', text })
    } else if (kind === 'tool_call') {
      const callId = String(u.toolCallId || randomUUID())
      this.emit(id, {
        type: 'tool.call',
        callId,
        name: String(u.name || u.title || 'tool'),
        title: String(u.title || u.name || '调用工具'),
        input: asObj(u.rawInput),
        status: 'running',
      })
    } else if (kind === 'tool_call_update' && typeof u.toolCallId === 'string') {
      const rawSt = String(u.status || '').toLowerCase()
      const status = rawSt === 'completed' ? 'completed' : rawSt === 'failed' || rawSt === 'error' ? 'failed' : 'running'
      const out = extractTextContent(u.content) || (typeof u.rawOutput === 'string' ? u.rawOutput : undefined)
      this.emit(id, {
        type: 'tool.update',
        callId: u.toolCallId,
        status,
        title: typeof u.title === 'string' ? u.title : undefined,
        outputTail: out,
        isError: status === 'failed',
      })
    } else if (kind === 'plan') {
      const steps = parsePlanSteps(u.entries ?? u.steps)
      if (steps.length > 0) this.emit(id, { type: 'plan.update', steps })
    } else if (kind === 'usage_update') {
      const used = typeof u.used === 'number' ? u.used : 0
      const size = typeof u.size === 'number' && u.size > 0 ? u.size : 200_000
      this.emit(id, { type: 'context.usage', usage: { used, size, model: acp.modelId } })
    }
  }

  async sendMessage(
    id: string,
    text: string,
    opts: { images?: ImageAttachment[]; placement?: SubmitPlacement; source?: 'pc' | 'mobile' } = {},
  ): Promise<void> {
    const entry = this.getOrCreateLive(id)
    const placement = opts.placement || (entry.running ? 'followup' : 'turn')
    if (entry.running) {
      if (placement === 'now') {
        entry.queue.unshift({ text, images: opts.images, source: opts.source })
        this.cancel(id, false)
        return
      }
      entry.queue.push({ text, images: opts.images, source: opts.source })
      this.emit(id, { type: 'notice', level: 'info', message: `已排队（当前轮结束后自动发送）：${text.slice(0, 60)}` })
      return
    }
    await this.runTurn(id, entry, { text, images: opts.images, source: opts.source })
  }

  private async runTurn(id: string, entry: LiveSession, input: QueuedInput): Promise<void> {
    const summary = this.store.get(id)
    if (!summary) throw new Error('会话不存在')
    const userMsgId = randomUUID()
    const isFirst = summary.messageCount === 0
    const nextTitle = isFirst && summary.title === '新对话' ? input.text.trim().split('\n')[0]!.slice(0, 48) : summary.title
    entry.running = true
    entry.turn += 1
    entry.firstChunkMs = undefined
    entry.lastChunkMs = undefined
    const turnStart = Date.now()

    this.emit(id, {
      type: 'user.message',
      id: userMsgId,
      text: input.text,
      imageCount: input.images?.length || undefined,
      source: input.source,
    })
    if (nextTitle !== summary.title) this.emit(id, { type: 'session.title', title: nextTitle })
    this.emit(id, { type: 'turn.start', turn: entry.turn, userMessageId: userMsgId })
    this.updateSummary(id, {
      title: nextTitle,
      status: 'running',
      messageCount: summary.messageCount + 1,
      lastPreview: input.text.slice(0, 100),
    })

    try {
      const acp = await this.ensureAcp(id)
      const blocks: unknown[] = []
      if (input.text.trim()) blocks.push({ type: 'text', text: input.text })
      if (input.images && acp.supportsImages) {
        for (const img of input.images) {
          blocks.push({ type: 'image', mimeType: img.mimeType, data: img.dataBase64 })
        }
      }
      const res = await acp.prompt(blocks)
      const usage = parseUsageDelta(res.usage)
      const stopReason = String(res.stopReason || 'end_turn')
      const reason = stopReason.includes('cancel') ? 'interrupted' : 'completed'
      const decodeMs = entry.firstChunkMs && entry.lastChunkMs ? entry.lastChunkMs - entry.firstChunkMs : undefined
      this.emit(id, { type: 'turn.end', turn: entry.turn, reason, usage, durationMs: Date.now() - turnStart, decodeMs })
      this.updateSummary(id, { status: 'idle', pendingDecision: undefined })
      if (reason === 'completed') {
        this.pushQueue.broadcast({
          sessionId: id,
          kind: 'completed',
          channelId: 'agy-completed',
          title: `任务完成 · ${nextTitle}`,
          body: '反重力已完成本轮回复，点开查看结果。',
        })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.emit(id, { type: 'turn.end', turn: entry.turn, reason: 'error', error: msg, durationMs: Date.now() - turnStart })
      this.updateSummary(id, { status: 'error', pendingDecision: undefined })
      this.pushQueue.broadcast({
        sessionId: id,
        kind: 'error',
        channelId: 'agy-errors',
        title: `任务出错 · ${nextTitle}`,
        body: msg.slice(0, 120),
      })
    } finally {
      entry.running = false
      const next = entry.queue.shift()
      if (next) void this.runTurn(id, entry, next)
    }
  }

  cancel(id: string, dropQueued = true): void {
    const entry = this.live.get(id)
    if (!entry) return
    if (dropQueued) entry.queue = []
    for (const [reqId, dec] of entry.decisions) {
      if (dec.kind === 'permission') {
        entry.acp?.reply(dec.rpcId, { outcome: { outcome: 'cancelled' } })
        this.emit(id, { type: 'permission.resolved', requestId: reqId, outcome: 'cancelled' })
      } else {
        entry.acp?.reply(dec.rpcId, { action: 'cancel' })
        this.emit(id, { type: 'question.resolved', requestId: reqId, cancelled: true })
      }
    }
    entry.decisions.clear()
    entry.acp?.cancel()
  }

  respondPermission(id: string, requestId: string, optionId?: string, cancelled?: boolean): boolean {
    const entry = this.live.get(id)
    const dec = entry?.decisions.get(requestId)
    if (!entry || !dec || dec.kind !== 'permission') return false
    entry.decisions.delete(requestId)
    const outcome = cancelled || !optionId
      ? { outcome: 'cancelled' }
      : { outcome: 'selected', optionId }
    entry.acp?.reply(dec.rpcId, { outcome })
    this.emit(id, { type: 'permission.resolved', requestId, outcome: optionId || 'cancelled' })
    this.updateSummary(id, {
      status: entry.decisions.size > 0 ? 'requires-action' : entry.running ? 'running' : 'idle',
      pendingDecision: undefined,
    })
    return true
  }

  respondQuestion(
    id: string,
    requestId: string,
    answers?: Record<string, string | string[]>,
    cancelled?: boolean,
  ): boolean {
    const entry = this.live.get(id)
    const dec = entry?.decisions.get(requestId)
    if (!entry || !dec || dec.kind !== 'question' || !dec.questionReq) return false
    entry.decisions.delete(requestId)
    const reply = buildElicitationReply(dec.questionReq, answers, cancelled)
    entry.acp?.reply(dec.rpcId, reply)
    this.emit(id, { type: 'question.resolved', requestId, cancelled: Boolean(cancelled) })
    this.updateSummary(id, {
      status: entry.decisions.size > 0 ? 'requires-action' : entry.running ? 'running' : 'idle',
      pendingDecision: undefined,
    })
    return true
  }

  async setConfig(id: string, opts: { model?: string; effort?: string; permissionMode?: PermissionMode }): Promise<void> {
    if (opts.permissionMode === 'bypassPermissions' && !isBypassPermissionsAllowed()) {
      throw new Error('默认禁止跳过审批（bypassPermissions），如需开启请在电脑端设置 AGY_GO_ALLOW_BYPASS=1')
    }
    const entry = this.getOrCreateLive(id)
    const cur = this.store.get(id)
    if (!cur) return
    const needRestartForBypass =
      opts.permissionMode !== undefined &&
      ((opts.permissionMode === 'bypassPermissions') !== (cur.permissionMode === 'bypassPermissions'))
    this.updateSummary(id, {
      ...(opts.model ? { model: opts.model } : {}),
      ...(opts.effort ? { effort: opts.effort } : {}),
      ...(opts.permissionMode ? { permissionMode: opts.permissionMode } : {}),
    })
    if (entry.acp?.isOpen) {
      if (needRestartForBypass) {
        const old = entry.acp
        entry.acp = null
        await old.close()
      } else {
        await entry.acp.setConfig(opts)
      }
    }
    this.emit(id, { type: 'session.config', ...opts })
  }

  async deleteSession(id: string): Promise<boolean> {
    const entry = this.live.get(id)
    if (entry?.acp) await entry.acp.close()
    this.live.delete(id)
    const ok = this.store.delete(id)
    if (ok) this.notifyGlobal()
    return ok
  }

  async shutdown(): Promise<void> {
    await Promise.all([...this.live.values()].map((e) => e.acp?.close().catch(() => {})))
    this.live.clear()
  }
}
