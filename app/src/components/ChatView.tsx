import { useEffect, useRef, useState } from 'react'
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
  allowBypass: boolean
  onBack?: () => void
  onDelete: (id: string) => void
}

export function ChatView({ client, session, models, allowBypass, onBack, onDelete }: Props) {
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
  const seqRef = useRef(0)
  const sockRef = useRef<ReconnectingSocket | null>(null)

  useEffect(() => {
    seqRef.current = 0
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
        if (msg.type === 'replay') {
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

  const source = isNativeAndroid() || window.innerWidth < 860 ? 'mobile' : 'pc'

  return (
    <div className="main-pane" style={{ height: '100%' }}>
      <div className="topbar">
        {onBack && <button className="btn sm" onClick={onBack}>← 返回</button>}
        <div className="topbar-title">
          <div>{state.title}</div>
          <div className="mono muted" style={{ fontSize: 11, fontWeight: 400 }}>{state.cwd}</div>
        </div>
        <span className={`pill ${connected ? 'green' : 'red'}`}>{connected ? '同步中' : '重连中'}</span>
        <button className="btn sm" onClick={() => onDelete(session.id)}>删除</button>
      </div>

      <TelemetryBar
        state={state}
        models={models}
        allowBypass={allowBypass}
        onConfig={(patch: { model?: string; effort?: string; permissionMode?: PermissionMode }) =>
          sockRef.current?.send({ type: 'set_config', ...patch })
        }
        onOpenDiff={() => setDiffOpen(true)}
      />

      <MessageList state={state} />

      <DecisionPanel
        permissions={state.pendingPermissions}
        questions={state.pendingQuestions}
        onPermission={(requestId, optionId, cancelled) =>
          sockRef.current?.send({ type: 'permission_response', requestId, optionId, cancelled })
        }
        onQuestion={(requestId, answers, cancelled) =>
          sockRef.current?.send({ type: 'question_response', requestId, answers, cancelled })
        }
      />

      <Composer
        running={state.status === 'running' || state.status === 'requires-action'}
        commands={state.commands}
        onSend={(text: string, placement: SubmitPlacement, images: ImageAttachment[]) =>
          sockRef.current?.send({ type: 'send_message', text, placement, images, source })
        }
        onCancel={() => sockRef.current?.send({ type: 'cancel', dropQueued: true })}
      />

      {diffOpen && <DiffModal client={client} sessionId={session.id} onClose={() => setDiffOpen(false)} />}
    </div>
  )
}
