import { useEffect, useState } from 'react'
import type { PermissionRequest, QuestionRequest } from '@agy-go/protocol'

interface Props {
  permissions: PermissionRequest[]
  questions: QuestionRequest[]
  onPermission: (requestId: string, optionId?: string, cancelled?: boolean) => boolean
  onQuestion: (requestId: string, answers?: Record<string, string | string[]>, cancelled?: boolean) => boolean
}

export function DecisionPanel({ permissions, questions, onPermission, onQuestion }: Props) {
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({})
  const [otherTexts, setOtherTexts] = useState<Record<string, string>>({})
  const [submittedId, setSubmittedId] = useState<string | null>(null)
  const [sendError, setSendError] = useState('')
  const totalPending = permissions.length + questions.length
  const perm = permissions[0]
  const qReq = !perm ? questions[0] : undefined
  const activeRequestId = perm?.requestId ?? qReq?.requestId ?? null

  useEffect(() => {
    setAnswers({})
    setOtherTexts({})
    setSubmittedId(null)
    setSendError('')
  }, [activeRequestId])

  if (totalPending === 0) return null

  const trySend = (reqId: string, fn: () => boolean, onSent?: () => void) => {
    setSendError('')
    const ok = fn()
    if (ok) {
      setSubmittedId(reqId)
      onSent?.()
    } else {
      setSendError('连接暂时断开，请等待恢复后重试')
    }
  }

  if (perm) {
    const busy = submittedId === perm.requestId
    return (
      <div style={{ padding: '0 12px 8px' }}>
        <div className="card decision" style={{ marginBottom: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <span className="pill amber">等你审批{totalPending > 1 ? ` (1/${totalPending})` : ''}</span>
            <strong style={{ fontSize: 13 }}>{perm.title}</strong>
          </div>
          {sendError && <div className="pill red" style={{ marginBottom: 6 }}>{sendError}</div>}
          {perm.command && <div className="code-box" style={{ marginBottom: 8 }}>{perm.command}</div>}
          {perm.filePath && <div className="mono muted" style={{ fontSize: 12, marginBottom: 8 }}>{perm.filePath}</div>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {perm.options.map((opt) => (
              <button
                key={opt.optionId}
                disabled={busy}
                className={`btn sm ${opt.kind === 'reject' ? 'danger' : opt.kind === 'allow-once' ? 'primary' : ''}`}
                onClick={() => trySend(perm.requestId, () => onPermission(perm.requestId, opt.optionId, false))}
              >
                {busy ? '提交中…' : opt.label}
              </button>
            ))}
            <button disabled={busy} className="btn sm" onClick={() => trySend(perm.requestId, () => onPermission(perm.requestId, undefined, true))}>
              取消
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (qReq) {
    const busy = submittedId === qReq.requestId
    const buildFinalAnswers = (): Record<string, string | string[]> => {
      const merged: Record<string, string | string[]> = { ...answers }
      for (const q of qReq.questions) {
        const key = `q${q.index}`
        const extra = (otherTexts[key] || '').trim()
        if (!extra) continue
        if (q.multiSelect) {
          const prev = Array.isArray(merged[key]) ? (merged[key] as string[]) : []
          merged[key] = prev.includes(extra) ? prev : [...prev, extra]
        } else {
          merged[key] = extra
        }
      }
      return merged
    }
    return (
      <div style={{ padding: '0 12px 8px' }}>
        <div className="card decision" style={{ marginBottom: 0, maxHeight: '42vh', overflowY: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span className="pill amber">反重力提问{totalPending > 1 ? ` (1/${totalPending})` : ''}</span>
            <strong style={{ fontSize: 13 }}>{qReq.title || '请选择或输入你的回答'}</strong>
          </div>
          {sendError && <div className="pill red" style={{ marginBottom: 6 }}>{sendError}</div>}
          {qReq.questions.map((q) => {
            const key = `q${q.index}`
            const cur = answers[key]
            return (
              <div key={key} style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 6 }}>{q.question}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                  {q.options.map((opt) => {
                    const selected = q.multiSelect
                      ? Array.isArray(cur) && cur.includes(opt.value)
                      : cur === opt.value
                    return (
                      <button
                        key={opt.value}
                        className={`btn sm ${selected ? 'primary' : ''}`}
                        onClick={() => {
                          if (!q.multiSelect) setOtherTexts((prev) => ({ ...prev, [key]: '' }))
                          setAnswers((prev) => {
                            if (!q.multiSelect) return { ...prev, [key]: opt.value }
                            const arr = Array.isArray(prev[key]) ? (prev[key] as string[]) : []
                            const next = arr.includes(opt.value)
                              ? arr.filter((v) => v !== opt.value)
                              : [...arr, opt.value]
                            return { ...prev, [key]: next }
                          })
                        }}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
                {q.allowFreeText && (
                  <input
                    className="input"
                    placeholder={q.multiSelect ? '补充自定义项（不影响已勾选项）…' : '或输入自定义回答…'}
                    value={otherTexts[key] || ''}
                    onChange={(e) => {
                      const val = e.target.value
                      setOtherTexts((prev) => ({ ...prev, [key]: val }))
                      if (!q.multiSelect) setAnswers((prev) => ({ ...prev, [key]: val }))
                    }}
                  />
                )}
              </div>
            )
          })}
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              disabled={busy}
              className="btn sm primary"
              onClick={() =>
                trySend(qReq.requestId, () => onQuestion(qReq.requestId, buildFinalAnswers(), false), () => {
                  setAnswers({})
                  setOtherTexts({})
                })
              }
            >
              {busy ? '提交中…' : '提交回答'}
            </button>
            <button
              disabled={busy}
              className="btn sm"
              onClick={() =>
                trySend(qReq.requestId, () => onQuestion(qReq.requestId, undefined, true), () => {
                  setAnswers({})
                  setOtherTexts({})
                })
              }
            >
              跳过
            </button>
          </div>
        </div>
      </div>
    )
  }
  return null
}
