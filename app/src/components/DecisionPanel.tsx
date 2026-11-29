import { useState } from 'react'
import type { PermissionRequest, QuestionRequest } from '@agy-go/protocol'

interface Props {
  permissions: PermissionRequest[]
  questions: QuestionRequest[]
  onPermission: (requestId: string, optionId?: string, cancelled?: boolean) => void
  onQuestion: (requestId: string, answers?: Record<string, string | string[]>, cancelled?: boolean) => void
}

export function DecisionPanel({ permissions, questions, onPermission, onQuestion }: Props) {
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({})
  const [submittedId, setSubmittedId] = useState<string | null>(null)
  if (permissions.length === 0 && questions.length === 0) return null

  const perm = permissions[0]
  const qReq = !perm ? questions[0] : undefined

  if (perm) {
    const busy = submittedId === perm.requestId
    return (
      <div style={{ padding: '0 12px 8px' }}>
        <div className="card decision" style={{ marginBottom: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <span className="pill amber">等你审批</span>
            <strong style={{ fontSize: 13 }}>{perm.title}</strong>
          </div>
          {perm.command && <div className="code-box" style={{ marginBottom: 8 }}>{perm.command}</div>}
          {perm.filePath && <div className="mono muted" style={{ fontSize: 12, marginBottom: 8 }}>{perm.filePath}</div>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {perm.options.map((opt) => (
              <button
                key={opt.optionId}
                disabled={busy}
                className={`btn sm ${opt.kind === 'reject' ? 'danger' : opt.kind === 'allow-once' ? 'primary' : ''}`}
                onClick={() => { setSubmittedId(perm.requestId); onPermission(perm.requestId, opt.optionId, false) }}
              >
                {busy ? '提交中…' : opt.label}
              </button>
            ))}
            <button disabled={busy} className="btn sm" onClick={() => { setSubmittedId(perm.requestId); onPermission(perm.requestId, undefined, true) }}>
              取消
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (qReq) {
    const busy = submittedId === qReq.requestId
    return (
      <div style={{ padding: '0 12px 8px' }}>
        <div className="card decision" style={{ marginBottom: 0, maxHeight: '42vh', overflowY: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span className="pill amber">反重力提问</span>
            <strong style={{ fontSize: 13 }}>{qReq.title || '请选择或输入你的回答'}</strong>
          </div>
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
                    placeholder="或输入自定义回答…"
                    value={typeof cur === 'string' && !q.options.some((o) => o.value === cur) ? cur : ''}
                    onChange={(e) => setAnswers((prev) => ({ ...prev, [key]: e.target.value }))}
                  />
                )}
              </div>
            )
          })}
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              disabled={busy}
              className="btn sm primary"
              onClick={() => {
                setSubmittedId(qReq.requestId)
                onQuestion(qReq.requestId, answers, false)
                setAnswers({})
              }}
            >
              {busy ? '提交中…' : '提交回答'}
            </button>
            <button
              disabled={busy}
              className="btn sm"
              onClick={() => {
                setSubmittedId(qReq.requestId)
                onQuestion(qReq.requestId, undefined, true)
                setAnswers({})
              }}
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
