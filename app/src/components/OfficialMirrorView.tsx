import { useEffect, useState } from 'react'
import { ArrowRightLeft, ChevronLeft, FolderOpen } from 'lucide-react'
import type { OfficialConversationSummary, OfficialTranscriptItem, SessionSummary } from '@agy-go/protocol'
import type { ApiClient } from '../lib/api'
import { DirectoryModal } from './DirectoryModal'
import { MarkdownText } from './MarkdownText'

interface Props {
  client: ApiClient
  conversation: OfficialConversationSummary
  onBack?: () => void
  onHandedOff: (session: SessionSummary) => void
}

export function OfficialMirrorView({ client, conversation, onBack, onHandedOff }: Props) {
  const [items, setItems] = useState<OfficialTranscriptItem[]>([])
  const [summary, setSummary] = useState(conversation)
  const [targetCwd, setTargetCwd] = useState(conversation.cwdHint || '')
  const [browseOpen, setBrowseOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setTargetCwd(conversation.cwdHint || '')
    let active = true
    const load = () => {
      client
        .get<{ summary: OfficialConversationSummary; items: OfficialTranscriptItem[] }>(
          `/api/official/conversations/${conversation.source}/${encodeURIComponent(conversation.id)}`,
        )
        .then((res) => {
          if (!active) return
          setSummary(res.summary)
          setItems(res.items)
          if (res.summary.cwdHint) setTargetCwd((prev) => prev || res.summary.cwdHint || '')
        })
        .catch((err) => { if (active) setError(err instanceof Error ? err.message : String(err)) })
    }
    load()
    const timer = setInterval(load, 4000)
    return () => { active = false; clearInterval(timer) }
  }, [client, conversation.id, conversation.source])

  useEffect(() => {
    if (!browseOpen) return
    const onBackEvent = (ev: Event) => { ev.preventDefault(); setBrowseOpen(false) }
    window.addEventListener('agy-go-back', onBackEvent)
    return () => window.removeEventListener('agy-go-back', onBackEvent)
  }, [browseOpen])

  const handoff = async () => {
    setBusy(true)
    setError('')
    try {
      const res = await client.post<{ session: SessionSummary }>(
        `/api/official/conversations/${conversation.source}/${encodeURIComponent(conversation.id)}/handoff`,
        { cwd: targetCwd.trim() || undefined },
      )
      onHandedOff(res.session)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="main-pane" style={{ height: '100%' }}>
      <div className="topbar">
        {onBack && (
          <button className="btn ghost icon" onClick={onBack} aria-label="返回">
            <ChevronLeft size={20} />
          </button>
        )}
        <div className="topbar-title">
          <div>{summary.title}</div>
          <div className="muted" style={{ fontSize: 11, fontWeight: 400 }}>
            只读镜像 · {summary.source === 'antigravity-2.0' ? 'Antigravity 2.0 桌面端' : '独立 agy CLI'} · 4s 自动刷新
          </div>
        </div>
        <button className="btn sm primary" disabled={busy} onClick={() => void handoff()}>
          <ArrowRightLeft size={13} /> {busy ? '接力中…' : '转入工作台'}
        </button>
      </div>

      <div className="telemetry">
        <FolderOpen size={13} className="muted" style={{ flexShrink: 0 }} />
        <span className="mono muted" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {targetCwd || '默认用户主目录'}
        </span>
        <button className="btn sm" onClick={() => setBrowseOpen(true)}>切换目录</button>
      </div>

      <div className="scroll">
        <div className="msg-wrap">
          {error && <div className="pill red">{error}</div>}
          {items.map((item) => (
            <div key={item.stepIndex} className={item.role === 'user' ? 'bubble-user' : 'bubble-ai'}>
              {item.thinking && (
                <div className="muted" style={{ fontSize: 12, marginBottom: 6, borderLeft: '2px solid var(--border)', paddingLeft: 8 }}>
                  💭 {item.thinking.slice(0, 320)}{item.thinking.length > 320 ? '…' : ''}
                </div>
              )}
              {item.role === 'user' ? item.content : <MarkdownText text={item.content} />}
              {item.toolCalls && item.toolCalls.length > 0 && (
                <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {item.toolCalls.map((t, idx) => (
                    <span key={idx} className="pill mono">{t.name}</span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      {browseOpen && <DirectoryModal client={client} initialPath={targetCwd} onSelect={setTargetCwd} onClose={() => setBrowseOpen(false)} />}
    </div>
  )
}
