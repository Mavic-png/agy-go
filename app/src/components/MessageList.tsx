import { useEffect, useRef, useState } from 'react'
import { ArrowDown, Brain, CheckCircle2, ChevronDown, ChevronRight, Circle, Loader2, Sparkles, Terminal } from 'lucide-react'
import type { ChatRow, SessionViewState } from '@agy-go/projector'
import { MarkdownText } from './MarkdownText'

function ToolCard({ row }: { row: Extract<ChatRow, { kind: 'tool' }> }) {
  const [open, setOpen] = useState(row.status === 'running' || row.status === 'failed')
  const badge = row.status === 'completed' ? 'green' : row.status === 'failed' ? 'red' : 'blue'
  return (
    <div className="card" style={{ padding: '9px 12px', marginBottom: 0 }}>
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}
        onClick={() => setOpen((v) => !v)}
      >
        <Terminal size={14} className="muted" style={{ flexShrink: 0 }} />
        <span className={`pill ${badge}`} style={{ padding: '2px 8px', fontSize: 11 }}>
          {row.status === 'running' ? '执行中' : row.status === 'completed' ? '完成' : '失败'}
        </span>
        <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>{row.name}</span>
        <span className="muted" style={{ fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {row.title}
        </span>
        {open ? <ChevronDown size={15} className="muted" /> : <ChevronRight size={15} className="muted" />}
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
    <div className="card" style={{ padding: '9px 12px', marginBottom: 0, background: 'var(--surface-2)' }}>
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12 }}
        onClick={() => setOpen((v) => !v)}
      >
        <Brain size={14} style={{ color: 'var(--brand)', flexShrink: 0 }} />
        <span style={{ fontWeight: 600 }}>{row.streaming ? '正在思考…' : '思考过程'}</span>
        <span className="muted" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {open ? '' : row.text.slice(0, 80)}
        </span>
        {open ? <ChevronDown size={15} className="muted" /> : <ChevronRight size={15} className="muted" />}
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
            <div className="card" style={{ padding: 12, marginBottom: 0 }}>
              <div className="section-label" style={{ paddingTop: 0 }}>任务计划</div>
              {state.plan.map((s, i) => (
                <div key={i} style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  {s.status === 'completed'
                    ? <CheckCircle2 size={14} style={{ color: 'var(--green)', flexShrink: 0 }} />
                    : s.status === 'in_progress'
                      ? <Loader2 size={14} style={{ color: 'var(--blue)', flexShrink: 0 }} />
                      : <Circle size={14} className="muted" style={{ flexShrink: 0 }} />}
                  <span>{s.content}</span>
                </div>
              ))}
            </div>
          )}
          {state.rows.length === 0 && (
            <div className="empty-hero" style={{ padding: '56px 16px' }}>
              <div className="hero-icon" style={{ width: 46, height: 46, borderRadius: 14 }}>
                <Sparkles size={20} />
              </div>
              <div style={{ fontWeight: 600, fontSize: 15 }}>准备好开始同步对话</div>
              <div className="muted" style={{ fontSize: 12.5 }}>发送第一句话，电脑端与手机端会实时同屏输出。</div>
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
              const borderCol = row.level === 'error' ? 'var(--red)' : row.level === 'warn' ? 'var(--amber)' : 'var(--border)'
              const textCol = row.level === 'error' ? 'var(--red)' : row.level === 'warn' ? 'var(--amber)' : 'var(--text-muted)'
              return (
                <div
                  key={row.id}
                  className="card"
                  style={{
                    padding: '10px 13px',
                    marginBottom: 0,
                    fontSize: 13,
                    lineHeight: 1.55,
                    color: textCol,
                    borderColor: `color-mix(in srgb, ${borderCol} 45%, transparent)`,
                    background: `color-mix(in srgb, ${borderCol} 9%, var(--surface))`,
                  }}
                >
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
          <ArrowDown size={14} /> 回到底部
        </button>
      )}
    </div>
  )
}
