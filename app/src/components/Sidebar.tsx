import { useState } from 'react'
import type { HubInfoResponse, OfficialConversationSummary, ProjectSummary, SessionSummary } from '@agy-go/protocol'
import type { HostProfile } from '../lib/connection'

interface Props {
  hiddenOnMobile: boolean
  hostName: string
  hosts: HostProfile[]
  activeHostId: string | null
  info: HubInfoResponse | null
  sessions: SessionSummary[]
  projects: ProjectSummary[]
  officials: OfficialConversationSummary[]
  activeTab: 'sync' | 'official'
  selectedId: string | null
  onSelectHost: (id: string) => void
  onTabChange: (t: 'sync' | 'official') => void
  onSelectSession: (s: SessionSummary) => void
  onSelectOfficial: (c: OfficialConversationSummary) => void
  onNewTask: () => void
  onOpenConnect: () => void
}

function statusPill(status: string) {
  if (status === 'requires-action') return <span className="pill amber">等你决定</span>
  if (status === 'running') return <span className="pill blue">进行中</span>
  if (status === 'error' || status === 'failed') return <span className="pill red">出错</span>
  return <span className="pill green">空闲</span>
}

export function Sidebar(p: Props) {
  const [query, setQuery] = useState('')
  const [projectFilter, setProjectFilter] = useState('')

  const filteredSessions = p.sessions.filter((s) => {
    if (projectFilter && s.cwd !== projectFilter) return false
    if (query.trim()) {
      const q = query.trim().toLowerCase()
      return s.title.toLowerCase().includes(q) || s.projectName.toLowerCase().includes(q)
    }
    return true
  })

  const filteredOfficials = p.officials.filter((c) =>
    !query.trim() || c.title.toLowerCase().includes(query.trim().toLowerCase()),
  )

  const waiting = filteredSessions.filter((s) => s.status === 'requires-action')
  const running = filteredSessions.filter((s) => s.status === 'running')
  const recent = filteredSessions.filter((s) => s.status !== 'requires-action' && s.status !== 'running')

  const renderSessionCard = (s: SessionSummary) => (
    <div
      key={s.id}
      className={`card clickable ${s.status === 'requires-action' ? 'decision' : ''} ${p.selectedId === s.id ? 'active' : ''}`}
      onClick={() => p.onSelectSession(s)}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
        <strong style={{ fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.title}</strong>
        {statusPill(s.status)}
      </div>
      <div className="muted" style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>
        <span>📁 {s.projectName}</span>
        <span>{new Date(s.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      </div>
      {s.pendingDecision && (
        <div style={{ fontSize: 12, color: 'var(--amber)', marginTop: 4 }}>⚡ {s.pendingDecision.summary.slice(0, 60)}</div>
      )}
    </div>
  )

  return (
    <aside className={`sidebar ${p.hiddenOnMobile ? 'mobile-hidden' : ''}`}>
      <div className="topbar">
        <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ color: 'var(--brand)' }}>●</span>
          {p.hosts.length > 1 ? (
            <select
              className="pill"
              style={{ maxWidth: 155 }}
              value={p.activeHostId || ''}
              onChange={(e) => e.target.value && p.onSelectHost(e.target.value)}
              aria-label="切换电脑主机"
            >
              {p.hosts.map((h) => (
                <option key={h.id} value={h.id}>{h.name}</option>
              ))}
            </select>
          ) : (
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.info?.hostName || p.hostName}</span>
          )}
        </div>
        <button className="btn sm" onClick={p.onOpenConnect}>连接</button>
        <button className="btn sm primary" onClick={p.onNewTask}>+ 新建</button>
      </div>

      <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 8, borderBottom: '1px solid var(--border)' }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className={`btn sm ${p.activeTab === 'sync' ? 'primary' : ''}`} style={{ flex: 1 }} onClick={() => p.onTabChange('sync')}>
            同步工作台 ({p.sessions.length})
          </button>
          <button className={`btn sm ${p.activeTab === 'official' ? 'primary' : ''}`} style={{ flex: 1 }} onClick={() => p.onTabChange('official')}>
            官方 2.0 ({p.officials.length})
          </button>
        </div>
        <input className="input" placeholder="搜索对话或项目…" value={query} onChange={(e) => setQuery(e.target.value)} />
        {p.activeTab === 'sync' && p.projects.length > 0 && (
          <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
            <button className={`pill ${!projectFilter ? 'blue' : ''}`} onClick={() => setProjectFilter('')}>全部项目</button>
            {p.projects.map((proj) => (
              <button key={proj.path} className={`pill ${projectFilter === proj.path ? 'blue' : ''}`} onClick={() => setProjectFilter(proj.path)}>
                {proj.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="scroll" style={{ padding: 12 }}>
        {p.activeTab === 'sync' ? (
          <>
            {waiting.length > 0 && <div className="muted" style={{ fontSize: 11, marginBottom: 6 }}>等你决定</div>}
            {waiting.map(renderSessionCard)}
            {running.length > 0 && <div className="muted" style={{ fontSize: 11, margin: '8px 0 6px' }}>进行中</div>}
            {running.map(renderSessionCard)}
            {recent.length > 0 && <div className="muted" style={{ fontSize: 11, margin: '8px 0 6px' }}>最近对话</div>}
            {recent.map(renderSessionCard)}
            {filteredSessions.length === 0 && (
              <div className="muted" style={{ textAlign: 'center', padding: '32px 10px' }}>
                还没有同步对话，点右上角「+ 新建」开始，电脑和手机将实时同步。
              </div>
            )}
          </>
        ) : (
          <>
            {filteredOfficials.map((c) => (
              <div
                key={`${c.source}:${c.id}`}
                className={`card clickable ${p.selectedId === `${c.source}:${c.id}` ? 'active' : ''}`}
                onClick={() => p.onSelectOfficial(c)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                  <strong style={{ fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</strong>
                  {statusPill(c.status)}
                </div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {c.source === 'antigravity-2.0' ? 'Antigravity 2.0' : 'agy CLI'} · {c.stepCount} 步
                </div>
              </div>
            ))}
            {filteredOfficials.length === 0 && <div className="muted" style={{ textAlign: 'center', padding: 24 }}>未读取到官方本地对话</div>}
          </>
        )}
      </div>
    </aside>
  )
}
