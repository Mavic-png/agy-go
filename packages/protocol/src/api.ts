import type { EventEnvelope } from './events.js'
import type {
  ImageAttachment,
  ModelInfo,
  PermissionMode,
  SessionStatus,
  SubmitPlacement,
} from './types.js'

export interface SessionSummary {
  id: string
  nativeSessionId?: string
  title: string
  cwd: string
  projectName: string
  status: SessionStatus
  model?: string
  effort?: string
  permissionMode: PermissionMode
  createdAt: string
  updatedAt: string
  messageCount: number
  pendingDecision?: {
    kind: 'permission' | 'question'
    requestId: string
    summary: string
  }
  lastPreview?: string
  source: 'hub-acp'
}

export interface ProjectSummary {
  path: string
  name: string
  sessionCount: number
  updatedAt: string
  isGit?: boolean
  branch?: string | null
}

export interface OfficialConversationSummary {
  id: string
  source: 'antigravity-2.0' | 'agy-cli'
  title: string
  updatedAt: string
  stepCount: number
  model?: string
  status: 'running' | 'completed' | 'failed' | 'idle' | 'unknown'
  lastPreview?: string
  cwdHint?: string
}

export interface OfficialTranscriptItem {
  stepIndex: number
  role: 'user' | 'assistant' | 'tool' | 'system'
  createdAt?: string
  content: string
  thinking?: string
  model?: string
  toolCalls?: Array<{ name: string; args: Record<string, unknown> }>
  isError?: boolean
}

export interface AgyHealthStatus {
  installed: boolean
  binaryPath?: string
  version?: string
  status: 'not_installed' | 'unchecked' | 'ready' | 'login_required' | 'error'
  models: ModelInfo[]
  availableEfforts?: string[]
  currentModelId?: string
  currentEffort?: string
  error?: string
}

export interface HubInfoResponse {
  hostName: string
  version: string
  port: number
  lanUrls: string[]
  tunnelUrl?: string | null
  tunnelStatus: 'off' | 'starting' | 'ready' | 'error'
  tunnelError?: string
  agy: AgyHealthStatus
  conversationServiceAvailable: boolean
  allowBypassPermissions: boolean
}
