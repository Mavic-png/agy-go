import { useState } from 'react'
import {
  AlertTriangle,
  Folder,
  History,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Sparkles,
  Wifi,
  X,
  Zap,
} from 'lucide-react'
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
  onRefreshInfo?: () => void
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
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
        <strong style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {s.title}
        </strong>
        {statusPill(s.status)}
      </div>
      <div className="muted" style={{ fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          <Folder size={13} /> {s.projectName}
        </span>
        <span style={{ flexShrink: 0 }}>{new Date(s.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      </div>
      {s.pendingDecision && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--amber)', marginTop: 7 }}>
          <Zap size={13} style={{ flexShrink: 0 }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.pendingDecision.summary}</span>
        </div>
      )}
    </div>
  )

  const orbState = !p.info ? '' : p.info.agy.status === 'ready' ? 'ok' : 'warn'

  return (
    <aside className={`sidebar ${p.hiddenOnMobile ? 'mobile-hidden' : ''}`}>
      <div className="topbar">
        <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <span className={`brand-orb ${orbState}`} />
          {p.hosts.length > 1 ? (
            <select
              className="pill"
              style={{ maxWidth: 165 }}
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
        <button className="btn sm" onClick={p.onOpenConnect} title="连接设置">
          <Wifi size={14} /> 连接
        </button>
        <button className="btn sm primary" onClick={p.onNewTask}>
          <MessageSquarePlus size={14} /> 新建
        </button>
      </div>

      <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 10, borderBottom: '1px solid var(--border)' }}>
        <div className="segmented">
          <button className={`seg-btn ${p.activeTab === 'sync' ? 'active' : ''}`} onClick={() => p.onTabChange('sync')}>
            <Sparkles size={14} />
            <span>同步工作台</span>
            <span className="seg-count">{p.sessions.length}</span>
          </button>
          <button className={`seg-btn ${p.activeTab === 'official' ? 'active' : ''}`} onClick={() => p.onTabChange('official')}>
            <History size={14} />
            <span>官方 2.0</span>
            <span className="seg-count">{p.officials.length}</span>
          </button>
        </div>

        <div className="search-box">
          <Search size={15} className="search-ico" />
          <input className="input" placeholder="搜索对话或项目…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && (
            <button
              className="btn ghost icon"
              style={{ position: 'absolute', right: 4, width: 28, height: 28 }}
              onClick={() => setQuery('')}
              aria-label="清空搜索"
            >
              <X size={14} />
            </button>
          )}
        </div>

        {p.activeTab === 'sync' && p.projects.length > 0 && (
          <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
            <button className={`pill ${!projectFilter ? 'blue' : ''}`} onClick={() => setProjectFilter('')}>全部</button>
            {p.projects.map((proj) => (
              <button key={proj.path} className={`pill ${projectFilter === proj.path ? 'blue' : ''}`} onClick={() => setProjectFilter(proj.path)}>
                {proj.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="scroll" style={{ padding: '12px 14px' }}>
        {p.info?.agy.status === 'login_required' && (
          <div className="card callout-warn" style={{ padding: 12, marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13, color: 'var(--amber)', marginBottom: 5 }}>
              <AlertTriangle size={15} /> 电脑端 agy CLI 尚未登录
            </div>
            <div className="muted" style={{ fontSize: 12, lineHeight: 1.5, marginBottom: 8 }}>
              在电脑终端执行 <code className="md-inline-code">agy acp --login</code> 完成 Google 登录后即可发消息。
            </div>
            {p.onRefreshInfo && (
              <button className="btn sm" onClick={p.onRefreshInfo}>
                <RefreshCw size={13} /> 我已登录，刷新状态
              </button>
            )}
          </div>
        )}
        {p.activeTab === 'sync' ? (
          <>
            {waiting.length > 0 && <div className="section-label">等你决定</div>}
            {waiting.map(renderSessionCard)}
            {running.length > 0 && <div className="section-label" style={{ marginTop: 6 }}>进行中</div>}
            {running.map(renderSessionCard)}
            {recent.length > 0 && <div className="section-label" style={{ marginTop: 6 }}>最近对话</div>}
            {recent.map(renderSessionCard)}
            {filteredSessions.length === 0 && (
              <div className="empty-hero" style={{ padding: '44px 16px' }}>
                <div className="hero-icon" style={{ width: 48, height: 48, borderRadius: 15 }}>
                  <Sparkles size={22} />
                </div>
                <div style={{ fontWeight: 600, fontSize: 15 }}>开始你的第一条同步对话</div>
                <div className="muted" style={{ fontSize: 12.5 }}>
                  电脑与手机实时共享流式输出、审批卡片与代码改动。
                </div>
                <button className="btn primary" style={{ marginTop: 4 }} onClick={p.onNewTask}>
                  <MessageSquarePlus size={15} /> 新建同步对话
                </button>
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
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                  <strong style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {c.title}
                  </strong>
                  {statusPill(c.status)}
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {c.source === 'antigravity-2.0' ? 'Antigravity 2.0' : 'agy CLI'} · {c.stepCount} 步
                </div>
              </div>
            ))}
            {filteredOfficials.length === 0 && (
              <div className="muted" style={{ textAlign: 'center', padding: 36 }}>未读取到官方本地对话</div>
            )}
          </>
        )}
      </div>
    </aside>
  )
}
