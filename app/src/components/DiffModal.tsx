import { useEffect, useState } from 'react'
import { ChevronLeft, GitCompareArrows, X } from 'lucide-react'
import type { GitFileChange } from '@agy-go/protocol'
import type { ApiClient } from '../lib/api'

interface Props {
  client: ApiClient
  sessionId: string
  onClose: () => void
}

export function DiffModal({ client, sessionId, onClose }: Props) {
  const [branch, setBranch] = useState<string | null>(null)
  const [changes, setChanges] = useState<GitFileChange[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [diffText, setDiffText] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    client
      .get<{ isGit: boolean; branch: string | null; changes: GitFileChange[] }>(`/api/sessions/${sessionId}/changes`)
      .then((res) => {
        if (!active) return
        setBranch(res.branch)
        setChanges(res.changes)
        setLoading(false)
      })
      .catch(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [client, sessionId])

  useEffect(() => {
    if (!selected) return
    let active = true
    setDiffText('加载中…')
    client
      .get<{ diff: string }>(`/api/sessions/${sessionId}/diff?path=${encodeURIComponent(selected)}`)
      .then((res) => { if (active) setDiffText(res.diff || '(无文本差异)') })
      .catch(() => { if (active) setDiffText('读取差异失败') })
    return () => { active = false }
  }, [client, sessionId, selected])

  useEffect(() => {
    if (!selected) return
    const onBackEvent = (ev: Event) => {
      ev.preventDefault()
      setSelected(null)
    }
    window.addEventListener('agy-go-back', onBackEvent)
    return () => window.removeEventListener('agy-go-back', onBackEvent)
  }, [selected])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="topbar">
          {selected && (
            <button className="btn ghost icon" onClick={() => setSelected(null)} aria-label="返回列表">
              <ChevronLeft size={18} />
            </button>
          )}
          <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <GitCompareArrows size={16} style={{ color: 'var(--brand)' }} />
            <span>代码改动 {branch ? `· ${branch}` : ''}</span>
          </div>
          <button className="btn ghost icon" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </div>
        <div className="scroll" style={{ padding: 12 }}>
          {loading && <div className="muted">读取 Git 状态中…</div>}
          {!loading && !selected && changes.length === 0 && <div className="muted">当前工作目录暂无未提交改动。</div>}
          {!selected && changes.map((c) => (
            <div key={c.path} className="card clickable" style={{ display: 'flex', gap: 8, alignItems: 'center' }} onClick={() => setSelected(c.path)}>
              <span className={`pill mono ${c.status === 'D' ? 'red' : c.status === 'A' || c.status === '?' ? 'green' : 'amber'}`}>
                {c.status}
              </span>
              <span className="mono" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.path}</span>
            </div>
          ))}
          {selected && (() => {
            const lines = diffText.split('\n')
            let added = 0
            let removed = 0
            for (const l of lines) {
              if (l.startsWith('+') && !l.startsWith('+++')) added++
              else if (l.startsWith('-') && !l.startsWith('---')) removed++
            }
            return (
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <div className="mono muted" style={{ fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{selected}</div>
                  {(added > 0 || removed > 0) && (
                    <span className="pill mono">
                      <span style={{ color: 'var(--green)' }}>+{added}</span>
                      <span>/</span>
                      <span style={{ color: 'var(--red)' }}>-{removed}</span>
                    </span>
                  )}
                </div>
                <div className="code-box" style={{ fontSize: 11.5, padding: 0, whiteSpace: 'pre', overflowX: 'auto' }}>
                  {lines.map((line, i) => {
                    const cls = line.startsWith('@@')
                      ? 'diff-hunk'
                      : line.startsWith('+') && !line.startsWith('+++')
                        ? 'diff-add'
                        : line.startsWith('-') && !line.startsWith('---')
                          ? 'diff-del'
                          : ''
                    return <div key={i} className={`diff-line ${cls}`}>{line || ' '}</div>
                  })}
                </div>
              </div>
            )
          })()}
        </div>
      </div>
    </div>
  )
}
