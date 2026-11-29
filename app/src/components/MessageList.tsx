import { useEffect, useRef, useState } from 'react'
import type { ChatRow, SessionViewState } from '@agy-go/projector'
import { MarkdownText } from './MarkdownText'

function ToolCard({ row }: { row: Extract<ChatRow, { kind: 'tool' }> }) {
  const [open, setOpen] = useState(row.status === 'running' || row.status === 'failed')
  const badge = row.status === 'completed' ? 'green' : row.status === 'failed' ? 'red' : 'blue'
  return (
    <div className="card" style={{ padding: '8px 12px', marginBottom: 0 }}>
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={`pill ${badge}`}>{row.status === 'running' ? '执行中' : row.status === 'completed' ? '完成' : '失败'}</span>
        <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>{row.name}</span>
        <span className="muted" style={{ fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {row.title}
        </span>
        <span className="muted" style={{ fontSize: 11 }}>{open ? '收起' : '展开'}</span>
      </div>
      {open && (
        <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {row.input && Object.keys(row.input).length > 0 && (
            <div className="code-box">{JSON.stringify(row.input, null, 2)}</div>
          )}
          {row.outputTail && <div className="code-box">{row.outputTail}</div>}
        </div>
      )}
    </div>
  )
}

function ThinkingCard({ row }: { row: Extract<ChatRow, { kind: 'thinking' }> }) {
  const [open, setOpen] = useState(row.streaming)
  return (
    <div className="card" style={{ padding: '8px 12px', marginBottom: 0, background: 'var(--surface-2)' }}>
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12 }}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="pill">{row.streaming ? '思考中…' : '思考过程'}</span>
        <span className="muted" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {open ? '' : row.text.slice(0, 80)}
        </span>
        <span className="muted">{open ? '折叠' : '展开'}</span>
      </div>
      {open && (
        <div className="muted" style={{ marginTop: 6, fontSize: 12.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {row.text}
        </div>
      )}
    </div>
  )
}

export function MessageList({ state }: { state: SessionViewState }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const pinnedRef = useRef(true)
  const [showScrollBtn, setShowScrollBtn] = useState(false)

  const lastRow = state.rows[state.rows.length - 1]
  const lastTextLen = lastRow && (lastRow.kind === 'assistant' || lastRow.kind === 'thinking') ? lastRow.text.length : 0

  useEffect(() => {
    const el = scrollRef.current
    if (!el || !pinnedRef.current) return
    el.scrollTop = el.scrollHeight
  }, [state.rows.length, lastTextLen])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight
    const nearBottom = dist < 100
    pinnedRef.current = nearBottom
    setShowScrollBtn(!nearBottom)
  }

  const scrollToBottom = () => {
    const el = scrollRef.current
    if (!el) return
    pinnedRef.current = true
    setShowScrollBtn(false)
    el.scrollTop = el.scrollHeight
  }

  return (
    <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div ref={scrollRef} className="scroll" onScroll={handleScroll}>
        <div className="msg-wrap">
          {state.plan.length > 0 && (
            <div className="card" style={{ padding: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>任务计划</div>
              {state.plan.map((s, i) => (
                <div key={i} style={{ fontSize: 12.5, display: 'flex', gap: 6, marginBottom: 3 }}>
                  <span>{s.status === 'completed' ? '✅' : s.status === 'in_progress' ? '🔵' : '⬜'}</span>
                  <span>{s.content}</span>
                </div>
              ))}
            </div>
          )}
          {state.rows.length === 0 && (
            <div className="muted" style={{ textAlign: 'center', padding: '48px 16px' }}>
              发送第一句话开始同步对话，电脑和手机会实时同步显示。
            </div>
          )}
          {state.rows.map((row) => {
            if (row.kind === 'user') {
              return (
                <div key={row.id} className="bubble-user">
                  <div style={{ fontSize: 11, opacity: 0.72, marginBottom: 2 }}>
                    {row.source === 'pc' ? '电脑端' : row.source === 'mobile' ? '手机端' : '系统'}
                    {row.imageCount ? ` · 附 ${row.imageCount} 张图` : ''}
                  </div>
                  {row.text}
                </div>
              )
            }
            if (row.kind === 'thinking') return <ThinkingCard key={row.id} row={row} />
            if (row.kind === 'tool') return <ToolCard key={row.id} row={row} />
            if (row.kind === 'notice') {
              return (
                <div key={row.id} className={`pill ${row.level === 'error' ? 'red' : row.level === 'warn' ? 'amber' : ''}`}>
                  {row.message}
                </div>
              )
            }
            return (
              <div key={row.id} className="bubble-ai">
                <MarkdownText text={row.text} />
                {row.streaming && <span className="muted"> ▍</span>}
              </div>
            )
          })}
        </div>
      </div>
      {showScrollBtn && (
        <button className="btn sm primary scroll-bottom-btn" onClick={scrollToBottom}>
          ↓ 回到底部
        </button>
      )}
    </div>
  )
}
