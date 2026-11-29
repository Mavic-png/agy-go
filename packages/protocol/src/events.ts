import type {
  ContextUsage,
  PermissionMode,
  PermissionRequest,
  PlanStep,
  QuestionRequest,
  SessionCapabilities,
  SessionStatus,
  SlashCommandInfo,
  UsageDelta,
} from './types.js'

export interface EventEnvelope<T extends AgentEvent = AgentEvent> {
  seq: number
  ts: string
  sessionId: string
  event: T
}

export type AgentEvent =
  | {
      type: 'session.ready'
      nativeSessionId: string
      cwd: string
      title?: string
      model?: string
      effort?: string
      availableEfforts?: string[]
      permissionMode: PermissionMode
      contextWindow?: number
      version?: string
      capabilities: SessionCapabilities
    }
  | { type: 'session.status'; status: SessionStatus; detail?: string }
  | { type: 'session.title'; title: string }
  | { type: 'session.commands'; commands: SlashCommandInfo[] }
  | { type: 'session.config'; model?: string; effort?: string; permissionMode?: PermissionMode }
  | { type: 'turn.start'; turn: number; userMessageId?: string }
  | {
      type: 'turn.end'
      turn: number
      reason: 'completed' | 'interrupted' | 'error'
      error?: string
      usage?: UsageDelta
      durationMs?: number
      decodeMs?: number
    }
  | {
      type: 'user.message'
      id: string
      text: string
      imageCount?: number
      source?: 'pc' | 'mobile' | 'system'
    }
  | { type: 'assistant.thinking.delta'; text: string; startSeq?: number }
  | { type: 'assistant.text.delta'; text: string; startSeq?: number }
  | {
      type: 'tool.call'
      callId: string
      name: string
      title: string
      kind?: string
      input?: Record<string, unknown>
      status: 'pending' | 'running' | 'completed' | 'failed'
    }
  | {
      type: 'tool.update'
      callId: string
      status?: 'pending' | 'running' | 'completed' | 'failed'
      title?: string
      outputTail?: string
      isError?: boolean
    }
  | { type: 'plan.update'; steps: PlanStep[] }
  | { type: 'permission.request'; request: PermissionRequest }
  | { type: 'permission.resolved'; requestId: string; outcome: string }
  | { type: 'question.request'; request: QuestionRequest }
  | { type: 'question.resolved'; requestId: string; cancelled?: boolean }
  | { type: 'context.usage'; usage: ContextUsage }
  | { type: 'notice'; level: 'info' | 'warn' | 'error'; message: string }
