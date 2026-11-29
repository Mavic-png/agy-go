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
} from '@agy-go/protocol'

export type ChatRow =
  | {
      kind: 'user'
      id: string
      seq: number
      ts: string
      text: string
      imageCount?: number
      source?: 'pc' | 'mobile' | 'system'
    }
  | {
      kind: 'thinking'
      id: string
      seq: number
      ts: string
      text: string
      streaming: boolean
    }
  | {
      kind: 'assistant'
      id: string
      seq: number
      ts: string
      text: string
      streaming: boolean
    }
  | {
      kind: 'tool'
      id: string
      callId: string
      seq: number
      ts: string
      name: string
      title: string
      status: 'pending' | 'running' | 'completed' | 'failed'
      input?: Record<string, unknown>
      outputTail?: string
      isError?: boolean
    }
  | {
      kind: 'notice'
      id: string
      seq: number
      ts: string
      level: 'info' | 'warn' | 'error'
      message: string
    }

export interface SessionViewState {
  sessionId: string
  nativeSessionId?: string
  cwd: string
  title: string
  status: SessionStatus
  model?: string
  effort?: string
  availableEfforts?: string[]
  permissionMode: PermissionMode
  capabilities?: SessionCapabilities
  commands: SlashCommandInfo[]
  rows: ChatRow[]
  plan: PlanStep[]
  pendingPermissions: PermissionRequest[]
  pendingQuestions: QuestionRequest[]
  contextUsage?: ContextUsage
  totalUsage: Required<UsageDelta>
  lastSeq: number
  tps?: number
  activeTurn: number
  turnStartMs?: number
}
