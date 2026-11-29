import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Check, ChevronLeft, Pencil, Trash2, X } from 'lucide-react'
import type { ImageAttachment, ModelInfo, PermissionMode, SessionSummary, SubmitPlacement } from '@agy-go/protocol'
import { applyEvent, applyEvents, createInitialViewState, type SessionViewState } from '@agy-go/projector'
import { ReconnectingSocket, type ApiClient } from '../lib/api'
import { isNativeAndroid } from '../lib/nativeBridge'
import { Composer } from './Composer'
import { DecisionPanel } from './DecisionPanel'
import { DiffModal } from './DiffModal'
import { MessageList } from './MessageList'
import { TelemetryBar } from './TelemetryBar'

interface Props {
  client: ApiClient
  session: SessionSummary
  models: ModelInfo[]
  availableEfforts: string[]
  allowBypass: boolean
  onBack?: () => void
  onRename: (id: string, title: string) => Promise<void>
  onDelete: (id: string) => void
}

export function ChatView({ client, session, models, availableEfforts, allowBypass, onBack, onRename, onDelete }: Props) {
  const [state, setState] = useState<SessionViewState>(() => ({
    ...createInitialViewState(session.id),
    title: session.title,
    cwd: session.cwd,
    model: session.model,
    effort: session.effort,
    permissionMode: session.permissionMode,
    status: session.status,
  }))
  const [connected, setConnected] = useState(false)
  const [diffOpen, setDiffOpen] = useState(false)
  const [wsError, setWsError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [renameText, setRenameText] = useState('')
  const seqRef = useRef(0)
  const sockRef = useRef<ReconnectingSocket | null>(null)

  useEffect(() => {
    seqRef.current = 0
    setWsError('')
    setConfirmDelete(false)
    setRenaming(false)
    setState({
      ...createInitialViewState(session.id),
      title: session.title,
      cwd: session.cwd,
      model: session.model,
      effort: session.effort,
      permissionMode: session.permissionMode,
      status: session.status,
    })

    const sock = new ReconnectingSocket(
      () => client.wsUrlWithTicket(`/ws/${encodeURIComponent(session.id)}`, { afterSeq: seqRef.current }),
      (msg) => {
        if (msg.type === 'hello') {
          if (msg.latestSeq < seqRef.current) {
            seqRef.current = 0
            setState({
              ...createInitialViewState(session.id),
              title: session.title,
              cwd: session.cwd,
              model: session.model,
              effort: session.effort,
              permissionMode: session.permissionMode,
              status: msg.status,
            })
            sock.send({ type: 'sync', afterSeq: 0 })
          } else {
            setState((prev) => (prev.status === 'starting' ? { ...prev, status: msg.status } : prev))
          }
        } else if (msg.type === 'error') {
          setWsError(msg.message)
        } else if (msg.type === 'replay') {
          setState((prev) => {
            const next = applyEvents(prev, msg.events)
            seqRef.current = next.lastSeq
            return next
          })
        } else if (msg.type === 'event') {
          setState((prev) => {
            const next = applyEvent(prev, msg.envelope)
            seqRef.current = next.lastSeq
            return next
          })
        }
      },
      setConnected,
    )
    sockRef.current = sock
    return () => { sock.close(); sockRef.current = null }
  }, [client, session.id])

  useEffect(() => {
    if (!diffOpen) return
    const onBackEvent = (ev: Event) => {
      if (ev.defaultPrevented) return
      ev.preventDefault()
      setDiffOpen(false)
    }
    window.addEventListener('agy-go-back', onBackEvent)
    return () => window.removeEventListener('agy-go-back', onBackEvent)
  }, [diffOpen])

  const sendWs = (msg: Parameters<ReconnectingSocket['send']>[0]): boolean => {
    const ok = sockRef.current?.send(msg) ?? false
    if (!ok) setWsError('WebSocket 未连接，请稍候重试')
    return ok
  }

  const commitRename = async () => {
    const trimmed = renameText.trim()
    setRenaming(false)
    if (!trimmed || trimmed === state.title) return
    try {
      await onRename(session.id, trimmed)
    } catch (err) {
      setWsError(err instanceof Error ? err.message : '重命名失败')
    }
  }

  const source = isNativeAndroid() || window.innerWidth < 860 ? 'mobile' : 'pc'

  return (
    <div className="main-pane" style={{ height: '100%' }}>
      <div className="topbar">
        {onBack && (
          <button className="btn ghost icon" onClick={onBack} aria-label="返回">
            <ChevronLeft size={20} />
          </button>
        )}
        <div className="topbar-title">
          {renaming ? (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                className="input"
                style={{ padding: '5px 10px', fontSize: 13.5 }}
                value={renameText}
                autoFocus
                onChange={(e) => setRenameText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter') void commitRename()
                  if (e.key === 'Escape') setRenaming(false)
                }}
              />
              <button className="btn sm primary icon" onClick={() => void commitRename()} aria-label="保存"><Check size={15} /></button>
              <button className="btn ghost icon" onClick={() => setRenaming(false)} aria-label="取消"><X size={15} /></button>
            </div>
          ) : (
            <div
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', maxWidth: '100%' }}
              title="点击重命名会话"
              onClick={() => { setRenameText(state.title); setRenaming(true) }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{state.title}</span>
              <Pencil size={12} className="muted" style={{ flexShrink: 0, opacity: 0.7 }} />
            </div>
          )}
          <div className="mono muted" style={{ fontSize: 11, fontWeight: 400, overflow: 'hidden', textOverflow: 'ellipsis' }}>{state.cwd}</div>
        </div>
        <span className={`pill ${connected ? 'green' : 'red'}`} style={{ fontSize: 11.5 }}>
          <span className={`brand-orb ${connected ? 'ok' : ''}`} style={{ width: 6, height: 6, boxShadow: 'none' }} />
          {connected ? '同步中' : '重连中'}
        </span>
        {confirmDelete ? (
          <div style={{ display: 'flex', gap: 4 }}>
            <button className="btn sm danger" onClick={() => onDelete(session.id)}>确认删</button>
            <button className="btn ghost icon" onClick={() => setConfirmDelete(false)} aria-label="取消"><X size={15} /></button>
          </div>
        ) : (
          <button className="btn ghost icon" onClick={() => setConfirmDelete(true)} aria-label="删除会话">
            <Trash2 size={16} />
          </button>
        )}
      </div>

      <TelemetryBar
        state={state}
        models={models}
        availableEfforts={state.availableEfforts?.length ? state.availableEfforts : availableEfforts}
        allowBypass={allowBypass}
        onConfig={(patch: { model?: string; effort?: string; permissionMode?: PermissionMode }) =>
          void sendWs({ type: 'set_config', ...patch })
        }
        onOpenDiff={() => setDiffOpen(true)}
      />

      {wsError && (
        <div style={{ padding: '8px 14px', background: 'color-mix(in srgb, var(--red) 12%, var(--surface))', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8 }}>
          <AlertCircle size={15} style={{ color: 'var(--red)', flexShrink: 0 }} />
          <span style={{ color: 'var(--red)', fontSize: 12.5, flex: 1 }}>{wsError}</span>
          <button className="btn ghost icon" onClick={() => setWsError('')} aria-label="关闭提示"><X size={14} /></button>
        </div>
      )}

      <MessageList state={state} />

      <DecisionPanel
        permissions={state.pendingPermissions}
        questions={state.pendingQuestions}
        onPermission={(requestId, optionId, cancelled) =>
          sendWs({ type: 'permission_response', requestId, optionId, cancelled })
        }
        onQuestion={(requestId, answers, cancelled) =>
          sendWs({ type: 'question_response', requestId, answers, cancelled })
        }
      />

      <Composer
        running={state.status === 'running' || state.status === 'requires-action'}
        commands={state.commands}
        supportsImages={state.capabilities ? state.capabilities.images : true}
        onSend={(text: string, placement: SubmitPlacement, images: ImageAttachment[]) =>
          sendWs({ type: 'send_message', text, placement, images, source })
        }
        onCancel={() => void sendWs({ type: 'cancel', dropQueued: true })}
      />

      {diffOpen && <DiffModal client={client} sessionId={session.id} onClose={() => setDiffOpen(false)} />}
    </div>
  )
}
