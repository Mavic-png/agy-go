import { useCallback, useEffect, useMemo, useState } from 'react'
import type { HubInfoResponse, OfficialConversationSummary, ProjectSummary, SessionSummary } from '@agy-go/protocol'
import { ApiClient, ReconnectingSocket } from './lib/api'
import { getActiveHostId, loadHosts, saveHosts, setActiveHostId, type HostProfile } from './lib/connection'
import { isNativeAndroid, subscribeNotificationTap } from './lib/nativeBridge'
import { ChatView } from './components/ChatView'
import { ConnectModal } from './components/ConnectModal'
import { NewTaskModal } from './components/NewTaskModal'
import { OfficialMirrorView } from './components/OfficialMirrorView'
import { Sidebar } from './components/Sidebar'

export function App() {
  const [hosts, setHosts] = useState<HostProfile[]>(() => loadHosts())
  const [activeHostId, setActiveId] = useState<string | null>(() => getActiveHostId(loadHosts()))
  const activeHost = useMemo(() => hosts.find((h) => h.id === activeHostId) ?? hosts[0] ?? null, [hosts, activeHostId])
  const client = useMemo(() => (activeHost ? new ApiClient(activeHost) : null), [activeHost])

  const [info, setInfo] = useState<HubInfoResponse | null>(null)
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [officials, setOfficials] = useState<OfficialConversationSummary[]>([])
  const [activeTab, setActiveTab] = useState<'sync' | 'official'>('sync')
  const [selectedSession, setSelectedSession] = useState<SessionSummary | null>(null)
  const [selectedOfficial, setSelectedOfficial] = useState<OfficialConversationSummary | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const [connectOpen, setConnectOpen] = useState(() => isNativeAndroid() && loadHosts().length === 0)
  const [connError, setConnError] = useState('')

  const refreshAll = useCallback(async () => {
    if (!client) return
    try {
      const [i, s, p, o] = await Promise.all([
        client.get<HubInfoResponse>('/api/info'),
        client.get<{ sessions: SessionSummary[] }>('/api/sessions'),
        client.get<{ projects: ProjectSummary[] }>('/api/projects'),
        client.get<{ conversations: OfficialConversationSummary[] }>('/api/official/conversations?limit=30'),
      ])
      setInfo(i)
      setSessions(s.sessions)
      setProjects(p.projects)
      setOfficials(o.conversations)
      setConnError('')
    } catch (err) {
      setConnError(err instanceof Error ? err.message : '连接电脑失败')
    }
  }, [client])

  useEffect(() => {
    if (!client) return
    void refreshAll()
    const sock = new ReconnectingSocket(
      () => client.wsUrlWithTicket('/ws/global'),
      (msg) => { if (msg.type === 'sessions_changed') void refreshAll() },
    )
    const unsubTap = subscribeNotificationTap((sid) => {
      const found = sessions.find((x) => x.id === sid)
      if (found) { setSelectedOfficial(null); setSelectedSession(found) }
    })
    return () => { sock.close(); void unsubTap.then((fn) => fn()) }
  }, [client, refreshAll])

  const addHost = (host: HostProfile) => {
    const next = [host, ...hosts.filter((h) => h.url !== host.url)]
    setHosts(next)
    saveHosts(next)
    setActiveId(host.id)
    setActiveHostId(host.id)
  }

  const hasDetail = Boolean(selectedSession || selectedOfficial)

  return (
    <div className="app-shell">
      <Sidebar
        hiddenOnMobile={hasDetail}
        hostName={activeHost?.name || '未连接电脑'}
        info={info}
        sessions={sessions}
        projects={projects}
        officials={officials}
        activeTab={activeTab}
        selectedId={selectedSession?.id ?? (selectedOfficial ? `${selectedOfficial.source}:${selectedOfficial.id}` : null)}
        onTabChange={setActiveTab}
        onSelectSession={(s) => { setSelectedOfficial(null); setSelectedSession(s) }}
        onSelectOfficial={(c) => { setSelectedSession(null); setSelectedOfficial(c) }}
        onNewTask={() => (client ? setNewOpen(true) : setConnectOpen(true))}
        onOpenConnect={() => setConnectOpen(true)}
      />

      <main className={`main-pane ${!hasDetail ? 'mobile-hidden' : ''}`}>
        {!client ? (
          <div style={{ margin: 'auto', textAlign: 'center', padding: 24 }}>
            <h2 style={{ marginBottom: 8 }}>欢迎使用 AGY Go</h2>
            <p className="muted" style={{ marginBottom: 16 }}>扫码连接电脑端 Antigravity Sync Hub，实现电脑与手机实时同步对话。</p>
            <button className="btn primary" onClick={() => setConnectOpen(true)}>📷 扫码连接电脑</button>
          </div>
        ) : selectedSession ? (
          <ChatView
            client={client}
            session={selectedSession}
            models={info?.agy.models || []}
            allowBypass={Boolean(info?.allowBypassPermissions)}
            onBack={() => setSelectedSession(null)}
            onDelete={async (id) => {
              await client.del(`/api/sessions/${id}`)
              setSelectedSession(null)
              void refreshAll()
            }}
          />
        ) : selectedOfficial ? (
          <OfficialMirrorView
            client={client}
            conversation={selectedOfficial}
            onBack={() => setSelectedOfficial(null)}
            onHandedOff={(s) => {
              setSelectedOfficial(null)
              setActiveTab('sync')
              setSelectedSession(s)
              void refreshAll()
            }}
          />
        ) : (
          <div style={{ margin: 'auto', textAlign: 'center', padding: 24 }}>
            {connError && <div className="pill red" style={{ marginBottom: 12 }}>{connError}</div>}
            <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 8 }}>AGY Go · 反重力双端同步工作台</div>
            <div className="muted" style={{ marginBottom: 16 }}>
              {info?.agy.status === 'ready'
                ? `已连接 agy CLI ${info.agy.version || ''} · ${info.agy.models.length} 个可用模型`
                : info?.agy.status === 'login_required'
                  ? `检测到 agy CLI ${info.agy.version || ''}，请先在电脑终端执行 agy acp --login 登录 Google 账号`
                  : `反重力状态：${info?.agy.status || '检测中…'}`}
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button className="btn primary" onClick={() => setNewOpen(true)}>+ 新建同步对话</button>
              <button className="btn" onClick={() => setConnectOpen(true)}>📱 手机扫码连接</button>
              {info?.agy.status !== 'ready' && (
                <button className="btn" onClick={() => client && void client.get<HubInfoResponse>('/api/info?refresh=1').then(setInfo)}>
                  🔄 刷新状态
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      {newOpen && client && (
        <NewTaskModal
          client={client}
          projects={projects}
          models={info?.agy.models || []}
          allowBypass={Boolean(info?.allowBypassPermissions)}
          onCreated={(s) => { setSelectedOfficial(null); setActiveTab('sync'); setSelectedSession(s); void refreshAll() }}
          onClose={() => setNewOpen(false)}
        />
      )}
      {connectOpen && (
        <ConnectModal
          client={client}
          info={info}
          onAddHost={addHost}
          onRefreshInfo={() => void refreshAll()}
          onClose={() => setConnectOpen(false)}
        />
      )}
    </div>
  )
}
