export type SubmitPlacement = 'turn' | 'steer' | 'followup' | 'now'

export type SessionStatus = 'starting' | 'idle' | 'running' | 'requires-action' | 'error' | 'closed'

export type PermissionMode = 'default' | 'acceptEdits' | 'auto' | 'plan' | 'bypassPermissions'

export interface SessionCapabilities {
  images: boolean
  thinkingEffort: boolean
  modes: boolean
  resume: boolean
  cancel: boolean
  elicitation: boolean
  diffReview: boolean
}

export interface ModelInfo {
  id: string
  name: string
  supportedEfforts?: string[]
  defaultEffort?: string
}

export interface SlashCommandInfo {
  name: string
  description: string
  argumentHint?: string
}

export interface UsageDelta {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheCreationTokens?: number
}

export interface ContextUsage {
  used: number
  size: number
  model?: string
}

export interface PermissionOption {
  optionId: string
  label: string
  kind: 'allow-once' | 'allow-always' | 'reject'
}

export interface PermissionRequest {
  requestId: string
  toolCallId?: string
  toolName: string
  title: string
  description?: string
  command?: string
  filePath?: string
  defaultToNo?: boolean
  options: PermissionOption[]
}

export interface ElicitationOption {
  value: string
  label: string
}

export interface ElicitationQuestion {
  index: number
  question: string
  multiSelect: boolean
  options: ElicitationOption[]
  allowFreeText: boolean
}

export interface QuestionRequest {
  requestId: string
  toolCallId?: string
  title?: string
  questions: ElicitationQuestion[]
}

export interface PlanStep {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
}

export interface ImageAttachment {
  name: string
  mimeType: string
  dataBase64: string
}
