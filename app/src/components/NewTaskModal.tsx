import { useEffect, useState } from 'react'
import { FolderOpen, MessageSquarePlus, Sparkles, X } from 'lucide-react'
import type { ModelInfo, PermissionMode, ProjectSummary, SessionSummary } from '@agy-go/protocol'
import type { ApiClient } from '../lib/api'
import { isNativeAndroid } from '../lib/nativeBridge'
import { DirectoryModal } from './DirectoryModal'

interface Props {
  client: ApiClient
  projects: ProjectSummary[]
  models: ModelInfo[]
  availableEfforts: string[]
  allowBypass: boolean
  onCreated: (session: SessionSummary) => void
  onClose: () => void
}

export function NewTaskModal({ client, projects, models, availableEfforts, allowBypass, onCreated, onClose }: Props) {
  const [cwd, setCwd] = useState(projects[0]?.path || '')
  const [title, setTitle] = useState('')
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState('')
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('default')
  const [prompt, setPrompt] = useState('')
  const [browseOpen, setBrowseOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!browseOpen) return
    const onBackEvent = (ev: Event) => { ev.preventDefault(); setBrowseOpen(false) }
    window.addEventListener('agy-go-back', onBackEvent)
    return () => window.removeEventListener('agy-go-back', onBackEvent)
  }, [browseOpen])

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const res = await client.post<{ session: SessionSummary }>('/api/sessions', {
        cwd: cwd.trim() || undefined,
        title: title.trim() || undefined,
        model: model || undefined,
        effort: effort || undefined,
        permissionMode,
        initialPrompt: prompt.trim() || undefined,
        source: isNativeAndroid() || window.innerWidth < 860 ? 'mobile' : 'pc',
      })
      onCreated(res.session)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="topbar">
          <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <MessageSquarePlus size={16} style={{ color: 'var(--brand)' }} />
            <span>新建同步对话</span>
          </div>
          <button className="btn ghost icon" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </div>
        <div className="scroll" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {error && <div className="pill red" style={{ whiteSpace: 'normal', borderRadius: 10 }}>{error}</div>}
          <div>
            <div className="section-label">工作目录（留空即为日常对话）</div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              <input className="input mono" placeholder="留空使用用户主目录，或选项目…" value={cwd} onChange={(e) => setCwd(e.target.value)} />
              <button className="btn sm" onClick={() => setBrowseOpen(true)}><FolderOpen size={14} /> 浏览</button>
              <button className="btn sm" onClick={() => { setCwd(''); setTitle('日常对话') }}><Sparkles size={14} /> 日常</button>
            </div>
            {projects.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {projects.slice(0, 5).map((p) => (
                  <button key={p.path} className={`btn sm ${cwd === p.path ? 'primary' : ''}`} onClick={() => setCwd(p.path)}>
                    {p.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <select className="input" style={{ flex: 1, minWidth: 130 }} value={model} onChange={(e) => setModel(e.target.value)}>
              <option value="">默认模型</option>
              {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            {availableEfforts.length > 0 && (
              <select className="input" style={{ flex: 1, minWidth: 110 }} value={effort} onChange={(e) => setEffort(e.target.value)}>
                <option value="">思考: 默认</option>
                {availableEfforts.map((eff) => <option key={eff} value={eff}>思考: {eff}</option>)}
              </select>
            )}
            <select className="input" style={{ flex: 1, minWidth: 120 }} value={permissionMode} onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}>
              <option value="default">询问审批</option>
              <option value="acceptEdits">自动改文件</option>
              <option value="auto">自动模式</option>
              <option value="plan">规划模式</option>
              {allowBypass && <option value="bypassPermissions">跳过审批</option>}
            </select>
          </div>
          <input className="input" placeholder="会话标题（可选，默认取首句话）" value={title} onChange={(e) => setTitle(e.target.value)} />
          <textarea className="input" rows={3} placeholder="输入首条消息（可选）…" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          <button className="btn primary" disabled={busy} onClick={() => void submit()}>
            {busy ? '创建中…' : '创建并开始同步对话'}
          </button>
        </div>
      </div>
      {browseOpen && <DirectoryModal client={client} initialPath={cwd} onSelect={setCwd} onClose={() => setBrowseOpen(false)} />}
    </div>
  )
}
