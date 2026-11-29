import type { EventEnvelope } from './events.js'
import type { ImageAttachment, PermissionMode, SessionStatus, SubmitPlacement } from './types.js'

export type WsClientMessage =
  | {
      type: 'send_message'
      text: string
      images?: ImageAttachment[]
      placement?: SubmitPlacement
      source?: 'pc' | 'mobile'
    }
  | { type: 'cancel'; dropQueued?: boolean }
  | { type: 'permission_response'; requestId: string; optionId?: string; cancelled?: boolean }
  | {
      type: 'question_response'
      requestId: string
      answers?: Record<string, string | string[]>
      cancelled?: boolean
    }
  | { type: 'set_config'; model?: string; effort?: string; permissionMode?: PermissionMode }
  | { type: 'sync'; afterSeq?: number }
  | { type: 'ping'; ts: number }

export type WsServerMessage =
  | { type: 'hello'; sessionId: string; latestSeq: number; status: SessionStatus }
  | { type: 'replay'; events: EventEnvelope[]; truncated?: boolean }
  | { type: 'event'; envelope: EventEnvelope }
  | { type: 'sessions_changed' }
  | { type: 'error'; message: string; code?: string }
  | { type: 'pong'; ts: number }

export interface PushNotificationItem {
  id: string
  sessionId: string
  requestId?: string
  kind: 'decision' | 'completed' | 'error'
  channelId: 'agy-decisions' | 'agy-completed' | 'agy-errors'
  title: string
  body: string
  createdAt: string
}

export interface PairingOffer {
  pairSecret: string
  expiresAt: string
  lanUrl: string
  tunnelUrl?: string | null
  qrPayload: string
}

export interface PairedDevice {
  deviceId: string
  name: string
  platform: 'android' | 'web' | 'desktop'
  createdAt: string
  expiresAt: string
  lastSeenAt: string
  approved: boolean
}

export interface GitFileChange {
  path: string
  status: string
  staged: boolean
}
