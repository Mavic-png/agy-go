import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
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
import { isSensitivePath } from './workspaceApi.js'

export type SessionEventListener = (env: EventEnvelope) => void

interface QueuedInput {
  text: string
  images?: ImageAttachment[]
  source?: 'pc' | 'mobile'
}

interface PendingDecision {
  rpcId: RpcId
  kind: 'permission' | 'question'
  summary: string
  questionReq?: QuestionRequest
}

interface LiveSession {
  id: string
  acp: AgyAcpClient | null
  opening?: Promise<AgyAcpClient>
  openingCancelled: boolean
  deleted: boolean
  pendingBypassRestart: boolean
  seq: number
  turn: number
  running: boolean
  firstChunkMs?: number
  lastChunkMs?: number
  queue: QueuedInput[]
  decisions: Map<string, PendingDecision>
  subscribers: Set<SessionEventListener>
  persistedEvents: EventEnvelope[]
  pendingDeltaType?: 'assistant.text.delta' | 'assistant.thinking.delta'
  pendingDeltaChunks: EventEnvelope[]
  pendingDeltaLen: number
}

const ROW_SEALING_EVENTS = new Set<AgentEvent['type']>([
  'turn.start',
  'turn.end',
  'user.message',
  'tool.call',
  'notice',
])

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

  private recoverDanglingEvents(id: string, events: EventEnvelope[]): EventEnvelope[] {
    if (events.length === 0) return events
    const openPerms = new Set<string>()
    const openQuestions = new Set<string>()
    let openTurn: number | null = null
    let seq = events[events.length - 1]!.seq

    for (const env of events) {
      const ev = env.event
      if (ev.type === 'permission.request') openPerms.add(ev.request.requestId)
      else if (ev.type === 'permission.resolved') openPerms.delete(ev.requestId)
      else if (ev.type === 'question.request') openQuestions.add(ev.request.requestId)
      else if (ev.type === 'question.resolved') openQuestions.delete(ev.requestId)
      else if (ev.type === 'turn.start') openTurn = ev.turn
      else if (ev.type === 'turn.end') openTurn = null
    }
    if (openPerms.size === 0 && openQuestions.size === 0 && openTurn === null) return events

    const now = new Date().toISOString()
    const recovered = [...events]
    const appendRecovery = (event: AgentEvent) => {
      const env: EventEnvelope = { seq: ++seq, ts: now, sessionId: id, event }
      this.store.appendEvent(id, env)
      recovered.push(env)
    }
    for (const requestId of openPerms) appendRecovery({ type: 'permission.resolved', requestId, outcome: 'cancelled' })
    for (const requestId of openQuestions) appendRecovery({ type: 'question.resolved', requestId, cancelled: true })
    if (openTurn !== null) {
      appendRecovery({ type: 'notice', level: 'warn', message: 'Hub 服务曾重启，上一轮未完成的输出已中止。' })
      appendRecovery({ type: 'turn.end', turn: openTurn, reason: 'interrupted' })
    }
    return recovered
  }

  private getOrCreateLive(id: string): LiveSession {
    let entry = this.live.get(id)
    if (!entry) {
      const rawEvents = this.store.readEvents(id)
      const existing = this.store.get(id) ? this.recoverDanglingEvents(id, rawEvents) : rawEvents
      const maxSeq = existing.length > 0 ? existing[existing.length - 1]!.seq : 0
      entry = {
        id,
        acp: null,
        openingCancelled: false,
        deleted: false,
        pendingBypassRestart: false,
        seq: maxSeq,
        turn: 0,
        running: false,
        queue: [],
        decisions: new Map(),
        subscribers: new Set(),
        persistedEvents: existing,
        pendingDeltaChunks: [],
        pendingDeltaLen: 0,
      }
      this.live.set(id, entry)
    }
    return entry
  }

  private flushPendingDelta(id: string, entry: LiveSession): void {
    if (entry.deleted || !this.store.get(id)) {
      entry.pendingDeltaChunks = []
      entry.pendingDeltaType = undefined
      entry.pendingDeltaLen = 0
      return
    }
    if (!entry.pendingDeltaType || entry.pendingDeltaChunks.length === 0) return
    const text = entry.pendingDeltaChunks
      .map((c) => (c.event.type === 'assistant.text.delta' || c.event.type === 'assistant.thinking.delta' ? c.event.text : ''))
      .join('')
    const first = entry.pendingDeltaChunks[0]!
    const last = entry.pendingDeltaChunks[entry.pendingDeltaChunks.length - 1]!
    const compacted: EventEnvelope = {
      seq: last.seq,
      ts: last.ts,
      sessionId: id,
      event: { type: entry.pendingDeltaType, text, startSeq: first.seq },
    }
    entry.pendingDeltaChunks = []
    entry.pendingDeltaType = undefined
    entry.pendingDeltaLen = 0
    this.store.appendEvent(id, compacted)
    const prevLast = entry.persistedEvents[entry.persistedEvents.length - 1]
    if (prevLast && compacted.seq < prevLast.seq) {
      entry.persistedEvents.push(compacted)
      entry.persistedEvents.sort((a, b) => a.seq - b.seq)
    } else {
      entry.persistedEvents.push(compacted)
    }
  }

  emit(id: string, event: AgentEvent): EventEnvelope {
    const entry = this.getOrCreateLive(id)
    if (entry.deleted || !this.store.get(id)) {
      return { seq: entry.seq, ts: new Date().toISOString(), sessionId: id, event }
    }
    const isDelta = event.type === 'assistant.text.delta' || event.type === 'assistant.thinking.delta'
    if (isDelta) {
      if (entry.pendingDeltaType && entry.pendingDeltaType !== event.type) {
        this.flushPendingDelta(id, entry)
      }
      const env: EventEnvelope = { seq: ++entry.seq, ts: new Date().toISOString(), sessionId: id, event }
      entry.pendingDeltaType = event.type
      entry.pendingDeltaChunks.push(env)
      entry.pendingDeltaLen += event.text.length
      for (const sub of entry.subscribers) {
        try { sub(env) } catch { /* ignore */ }
      }
      return env
    }
    if (ROW_SEALING_EVENTS.has(event.type)) {
      this.flushPendingDelta(id, entry)
    }
    const env: EventEnvelope = { seq: ++entry.seq, ts: new Date().toISOString(), sessionId: id, event }
    this.store.appendEvent(id, env)
    entry.persistedEvents.push(env)
    for (const sub of entry.subscribers) {
      try { sub(env) } catch { /* ignore */ }
    }
    return env
  }

  private nextPendingDecision(entry: LiveSession): SessionSummary['pendingDecision'] {
    const first = entry.decisions.entries().next()
    if (first.done) return undefined
    const [requestId, dec] = first.value
    return { kind: dec.kind, requestId, summary: dec.summary }
  }

  private resolveAllPendingDecisions(id: string, entry: LiveSession, replyAcp: boolean): void {
    if (entry.decisions.size === 0) return
    const items = [...entry.decisions.entries()]
    entry.decisions.clear()
    for (const [reqId, dec] of items) {
      if (dec.kind === 'permission') {
        if (replyAcp) entry.acp?.reply(dec.rpcId, { outcome: { outcome: 'cancelled' } })
        this.emit(id, { type: 'permission.resolved', requestId: reqId, outcome: 'cancelled' })
      } else {
        if (replyAcp) entry.acp?.reply(dec.rpcId, { action: 'cancel' })
        this.emit(id, { type: 'question.resolved', requestId: reqId, cancelled: true })
      }
    }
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
    const rawCwd = opts.cwd?.trim()
    const cwd = rawCwd ? resolve(rawCwd) : homedir()
    if (rawCwd && isSensitivePath(cwd)) {
      throw new Error('禁止将系统或敏感凭据目录设为会话工作目录')
    }
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
      throw new Error(`工作目录不存在或不是文件夹：${cwd}`)
    }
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
    const entry = this.getOrCreateLive(id)
    const persisted = afterSeq > 0
      ? entry.persistedEvents.filter((e) => e.seq > afterSeq)
      : entry.persistedEvents
    const pending = afterSeq > 0
      ? entry.pendingDeltaChunks.filter((e) => e.seq > afterSeq)
      : entry.pendingDeltaChunks
    return pending.length > 0 ? [...persisted, ...pending] : [...persisted]
  }

  renameSession(id: string, title: string): SessionSummary | null {
    const clean = title.trim().slice(0, 80)
    if (!clean) return null
    const cur = this.store.get(id)
    if (!cur) return null
    this.updateSummary(id, { title: clean })
    this.emit(id, { type: 'session.title', title: clean })
    return this.store.get(id) ?? null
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
      if (entry.deleted || !this.store.get(id)) {
        await acp.close()
        throw new Error('会话已删除')
      }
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
        availableEfforts: acp.availableEfforts,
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
      this.flushPendingDelta(id, entry)
      this.resolveAllPendingDecisions(id, entry, false)
      if (entry.running) {
        entry.running = false
        this.updateSummary(id, { status: 'error', pendingDecision: undefined })
      }
    }
    acp.onMessage = (method, params, rpcId) => {
      if (method === 'session/request_permission' && rpcId !== undefined) {
        const req = parsePermissionRequest(String(rpcId), params)
        const decSummary = req.command || req.title
        entry.decisions.set(req.requestId, { rpcId, kind: 'permission', summary: decSummary })
        this.emit(id, { type: 'permission.request', request: req })
        this.updateSummary(id, {
          status: 'requires-action',
          pendingDecision: this.nextPendingDecision(entry),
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
        const firstQ = req.questions[0]?.question || req.title || '有新问题等待回答'
        entry.decisions.set(req.requestId, { rpcId, kind: 'question', summary: firstQ, questionReq: req })
        this.emit(id, { type: 'question.request', request: req })
        this.updateSummary(id, {
          status: 'requires-action',
          pendingDecision: this.nextPendingDecision(entry),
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
    entry.openingCancelled = false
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
      if (entry.pendingBypassRestart && entry.acp) {
        entry.pendingBypassRestart = false
        const old = entry.acp
        entry.acp = null
        await old.close()
      }
      const acp = await this.ensureAcp(id)
      if (entry.openingCancelled) {
        this.emit(id, { type: 'turn.end', turn: entry.turn, reason: 'interrupted', durationMs: Date.now() - turnStart })
        this.updateSummary(id, { status: 'idle', pendingDecision: undefined })
        return
      }
      const blocks: unknown[] = []
      if (input.text.trim()) blocks.push({ type: 'text', text: input.text })
      if (input.images && input.images.length > 0) {
        if (acp.supportsImages) {
          for (const img of input.images) {
            blocks.push({ type: 'image', mimeType: img.mimeType, data: img.dataBase64 })
          }
        } else {
          this.emit(id, { type: 'notice', level: 'warn', message: '当前模型或 CLI 暂不支持图片输入，已忽略附带图片。' })
        }
      }
      if (blocks.length === 0) {
        throw new Error('当前模型不支持图片输入，请输入文字内容后重试')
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
      if (entry.deleted || !this.store.get(id)) return
      const rawMsg = err instanceof Error ? err.message : String(err)
      const msg = rawMsg === 'LOGIN_REQUIRED'
        ? '本机 agy CLI 尚未登录 Google 账号：请在电脑终端运行 agy acp --login 完成登录（一次登录长期有效），完成后即可直接发送消息。'
        : rawMsg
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
      if (!entry.deleted && this.store.get(id)) {
        const next = entry.queue.shift()
        if (next) void this.runTurn(id, entry, next)
      }
    }
  }

  cancel(id: string, dropQueued = true): void {
    const entry = this.live.get(id)
    if (!entry) return
    entry.openingCancelled = true
    if (dropQueued) entry.queue = []
    this.resolveAllPendingDecisions(id, entry, true)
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
    const nextPending = this.nextPendingDecision(entry)
    this.updateSummary(id, {
      status: nextPending ? 'requires-action' : entry.running ? 'running' : 'idle',
      pendingDecision: nextPending,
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
    const nextPending = this.nextPendingDecision(entry)
    this.updateSummary(id, {
      status: nextPending ? 'requires-action' : entry.running ? 'running' : 'idle',
      pendingDecision: nextPending,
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
        if (entry.running) {
          entry.pendingBypassRestart = true
          this.emit(id, { type: 'notice', level: 'info', message: '权限模式已更新，将在当前轮结束后自动重启生效。' })
        } else {
          const old = entry.acp
          entry.acp = null
          await old.close()
        }
      } else {
        await entry.acp.setConfig(opts)
      }
    }
    this.emit(id, { type: 'session.config', ...opts })
  }

  async deleteSession(id: string): Promise<boolean> {
    const entry = this.live.get(id)
    const ok = this.store.delete(id)
    if (entry) {
      entry.deleted = true
      entry.openingCancelled = true
      entry.queue = []
      entry.decisions.clear()
      entry.subscribers.clear()
      entry.pendingDeltaChunks = []
      entry.pendingDeltaType = undefined
      entry.pendingDeltaLen = 0
      if (entry.acp) {
        const activeAcp = entry.acp
        entry.acp = null
        await activeAcp.close()
      }
    }
    this.live.delete(id)
    if (ok) this.notifyGlobal()
    return ok
  }

  async shutdown(): Promise<void> {
    for (const [id, entry] of this.live) {
      this.flushPendingDelta(id, entry)
    }
    await Promise.all([...this.live.values()].map((e) => e.acp?.close().catch(() => {})))
    this.live.clear()
  }
}
