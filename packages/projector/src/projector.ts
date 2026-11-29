import type { EventEnvelope } from '@agy-go/protocol'
import type { ChatRow, SessionViewState } from './types.js'

const MAX_ROWS = 800
const MAX_OUTPUT_TAIL = 4096

export function createInitialViewState(sessionId: string): SessionViewState {
  return {
    sessionId,
    cwd: '',
    title: '新对话',
    status: 'starting',
    permissionMode: 'default',
    commands: [],
    rows: [],
    plan: [],
    pendingPermissions: [],
    pendingQuestions: [],
    totalUsage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
    },
    lastSeq: 0,
    activeTurn: 0,
  }
}

function sealStreaming(rows: ChatRow[]): ChatRow[] {
  let changed = false
  const next = rows.map((row) => {
    if ((row.kind === 'assistant' || row.kind === 'thinking') && row.streaming) {
      changed = true
      return { ...row, streaming: false }
    }
    return row
  })
  return changed ? next : rows
}

function appendRow(rows: ChatRow[], row: ChatRow): ChatRow[] {
  const next = [...rows, row]
  return next.length > MAX_ROWS ? next.slice(next.length - MAX_ROWS) : next
}

function trimTail(text: string): string {
  return text.length > MAX_OUTPUT_TAIL ? `…${text.slice(text.length - MAX_OUTPUT_TAIL)}` : text
}

export function applyEvent(state: SessionViewState, envelope: EventEnvelope): SessionViewState {
  if (envelope.seq <= state.lastSeq) return state
  const { event, seq, ts } = envelope
  const base: SessionViewState = { ...state, lastSeq: seq }

  switch (event.type) {
    case 'session.ready':
      return {
        ...base,
        nativeSessionId: event.nativeSessionId,
        cwd: event.cwd,
        title: event.title || base.title,
        model: event.model ?? base.model,
        effort: event.effort ?? base.effort,
        availableEfforts: event.availableEfforts ?? base.availableEfforts,
        permissionMode: event.permissionMode,
        capabilities: event.capabilities,
        status: base.status === 'starting' ? 'idle' : base.status,
        contextUsage: event.contextWindow
          ? { used: base.contextUsage?.used ?? 0, size: event.contextWindow, model: event.model }
          : base.contextUsage,
      }
    case 'session.status':
      return { ...base, status: event.status }
    case 'session.title':
      return { ...base, title: event.title }
    case 'session.commands':
      return { ...base, commands: event.commands }
    case 'session.config':
      return {
        ...base,
        model: event.model ?? base.model,
        effort: event.effort ?? base.effort,
        permissionMode: event.permissionMode ?? base.permissionMode,
      }
    default:
      return applyTurnAndStreamEvent(base, envelope)
  }
}

function applyTurnAndStreamEvent(base: SessionViewState, envelope: EventEnvelope): SessionViewState {
  const { event, seq, ts } = envelope
  switch (event.type) {
    case 'turn.start':
      return {
        ...base,
        activeTurn: event.turn,
        turnStartMs: Date.parse(ts) || Date.now(),
        status: 'running',
        rows: sealStreaming(base.rows),
      }
    case 'turn.end': {
      const usage = event.usage
      const totalUsage = usage
        ? {
            inputTokens: base.totalUsage.inputTokens + (usage.inputTokens ?? 0),
            outputTokens: base.totalUsage.outputTokens + (usage.outputTokens ?? 0),
            cacheReadTokens: base.totalUsage.cacheReadTokens + (usage.cacheReadTokens ?? 0),
            cacheCreationTokens: base.totalUsage.cacheCreationTokens + (usage.cacheCreationTokens ?? 0),
          }
        : base.totalUsage
      const tps =
        usage?.outputTokens && event.decodeMs && event.decodeMs >= 500
          ? Math.round((usage.outputTokens / (event.decodeMs / 1000)) * 10) / 10
          : base.tps
      const nextRows =
        event.reason === 'error' && event.error
          ? appendRow(sealStreaming(base.rows), {
              kind: 'notice',
              id: `err-${seq}`,
              seq,
              ts,
              level: 'error',
              message: event.error,
            })
          : sealStreaming(base.rows)
      return {
        ...base,
        status: event.reason === 'error' ? 'error' : 'idle',
        rows: nextRows,
        totalUsage,
        tps,
      }
    }
    case 'user.message':
      return {
        ...base,
        rows: appendRow(sealStreaming(base.rows), {
          kind: 'user',
          id: event.id,
          seq,
          ts,
          text: event.text,
          imageCount: event.imageCount,
          source: event.source,
        }),
      }
    case 'assistant.thinking.delta':
    case 'assistant.text.delta': {
      const targetKind = event.type === 'assistant.thinking.delta' ? 'thinking' : 'assistant'
      const last = base.rows[base.rows.length - 1]
      if (last && last.kind === targetKind && last.streaming) {
        const nextText =
          event.startSeq !== undefined && event.startSeq === last.seq
            ? event.text
            : last.text + event.text
        const updated: ChatRow = { ...last, text: nextText }
        return { ...base, rows: [...base.rows.slice(0, -1), updated] }
      }
      const rowSeq = event.startSeq ?? seq
      return {
        ...base,
        rows: appendRow(sealStreaming(base.rows), {
          kind: targetKind,
          id: `${targetKind}-${rowSeq}`,
          seq: rowSeq,
          ts,
          text: event.text,
          streaming: true,
        }),
      }
    }
    default:
      return applyToolAndDecisionEvent(base, envelope)
  }
}

function applyToolAndDecisionEvent(base: SessionViewState, envelope: EventEnvelope): SessionViewState {
  const { event, seq, ts } = envelope
  switch (event.type) {
    case 'tool.call':
      return {
        ...base,
        rows: appendRow(sealStreaming(base.rows), {
          kind: 'tool',
          id: `tool-${event.callId}`,
          callId: event.callId,
          seq,
          ts,
          name: event.name,
          title: event.title,
          status: event.status,
          input: event.input,
        }),
      }
    case 'tool.update': {
      const idx = base.rows.findIndex((r) => r.kind === 'tool' && r.callId === event.callId)
      if (idx < 0) return base
      const prev = base.rows[idx]!
      if (prev.kind !== 'tool') return base
      const updated: ChatRow = {
        ...prev,
        status: event.status ?? prev.status,
        title: event.title ?? prev.title,
        outputTail: event.outputTail !== undefined ? trimTail(event.outputTail) : prev.outputTail,
        isError: event.isError ?? prev.isError,
      }
      const nextRows = [...base.rows]
      nextRows[idx] = updated
      return { ...base, rows: nextRows }
    }
    case 'plan.update':
      return { ...base, plan: event.steps }
    case 'permission.request':
      return {
        ...base,
        status: 'requires-action',
        pendingPermissions: [
          ...base.pendingPermissions.filter((p) => p.requestId !== event.request.requestId),
          event.request,
        ],
      }
    case 'permission.resolved': {
      const pendingPermissions = base.pendingPermissions.filter((p) => p.requestId !== event.requestId)
      const stillPending = pendingPermissions.length > 0 || base.pendingQuestions.length > 0
      return {
        ...base,
        pendingPermissions,
        status: stillPending ? 'requires-action' : base.status === 'requires-action' ? 'running' : base.status,
      }
    }
    case 'question.request':
      return {
        ...base,
        status: 'requires-action',
        pendingQuestions: [
          ...base.pendingQuestions.filter((q) => q.requestId !== event.request.requestId),
          event.request,
        ],
      }
    case 'question.resolved': {
      const pendingQuestions = base.pendingQuestions.filter((q) => q.requestId !== event.requestId)
      const stillPending = base.pendingPermissions.length > 0 || pendingQuestions.length > 0
      return {
        ...base,
        pendingQuestions,
        status: stillPending ? 'requires-action' : base.status === 'requires-action' ? 'running' : base.status,
      }
    }
    case 'context.usage':
      return { ...base, contextUsage: event.usage }
    case 'notice':
      return {
        ...base,
        rows: appendRow(sealStreaming(base.rows), {
          kind: 'notice',
          id: `notice-${seq}`,
          seq,
          ts,
          level: event.level,
          message: event.message,
        }),
      }
    default:
      return base
  }
}

export function applyEvents(state: SessionViewState, events: readonly EventEnvelope[]): SessionViewState {
  let cur = state
  for (const env of events) cur = applyEvent(cur, env)
  return cur
}
