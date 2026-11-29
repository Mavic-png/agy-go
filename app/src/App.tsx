import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MessageSquarePlus, QrCode, RefreshCw, Smartphone, Sparkles } from 'lucide-react'
import type { HubInfoResponse, OfficialConversationSummary, ProjectSummary, SessionSummary } from '@agy-go/protocol'
import { ApiClient, ReconnectingSocket } from './lib/api'
import { getActiveHostId, isLocalWebHost, loadHosts, saveHosts, setActiveHostId, type HostProfile } from './lib/connection'
import {
  exitAndroidApp,
  isNativeAndroid,
  startAndroidDuty,
  stopAndroidDuty,
  subscribeBackButton,
  subscribeNotificationTap,
} from './lib/nativeBridge'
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
  const [connectOpen, setConnectOpen] = useState(() => {
    const initial = loadHosts()
    return (isNativeAndroid() && initial.length === 0) || (!isLocalWebHost() && !initial[0]?.token)
  })
  const [connError, setConnError] = useState('')
  const [pendingTapSessionId, setPendingTapSessionId] = useState<string | null>(null)
  const backStateRef = useRef({ connectOpen: false, newOpen: false, hasDetail: false })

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
      setSelectedSession((prev) => (prev ? s.sessions.find((x) => x.id === prev.id) ?? prev : null))
      setConnError('')
    } catch (err) {
      setConnError(err instanceof Error ? err.message : '连接电脑失败')
    }
  }, [client])

  useEffect(() => {
    const unsubTap = subscribeNotificationTap((sid) => {
      if (sid && sid !== 'test') setPendingTapSessionId(sid)
    })
    const unsubBack = subscribeBackButton(() => {
      const ev = new CustomEvent('agy-go-back', { cancelable: true })
      window.dispatchEvent(ev)
      if (ev.defaultPrevented) return
      const cur = backStateRef.current
      if (cur.connectOpen) { setConnectOpen(false); return }
      if (cur.newOpen) { setNewOpen(false); return }
      if (cur.hasDetail) { setSelectedSession(null); setSelectedOfficial(null); return }
      void exitAndroidApp()
    })
    return () => {
      void unsubTap.then((fn) => fn())
      void unsubBack.then((fn) => fn())
    }
  }, [])

  useEffect(() => {
    if (!pendingTapSessionId) return
    const found = sessions.find((x) => x.id === pendingTapSessionId)
    if (found) {
      setSelectedOfficial(null)
      setActiveTab('sync')
      setSelectedSession(found)
      setPendingTapSessionId(null)
      return
    }
    if (!client) return
    let active = true
    client
      .get<{ session: SessionSummary }>(`/api/sessions/${encodeURIComponent(pendingTapSessionId)}`)
      .then((res) => {
        if (!active) return
        setSelectedOfficial(null)
        setActiveTab('sync')
        setSelectedSession(res.session)
        setPendingTapSessionId(null)
        void refreshAll()
      })
      .catch(() => {
        if (active && sessions.length > 0) setPendingTapSessionId(null)
      })
    return () => { active = false }
  }, [pendingTapSessionId, sessions, client, refreshAll])

  useEffect(() => {
    if (!client) return
    void refreshAll()
    const sock = new ReconnectingSocket(
      () => client.wsUrlWithTicket('/ws/global'),
      (msg) => { if (msg.type === 'sessions_changed') void refreshAll() },
    )
    return () => { sock.close() }
  }, [client, refreshAll])

  const syncAndroidDutyForHost = useCallback(async (host: HostProfile) => {
    if (!isNativeAndroid()) return
    try {
      const api = new ApiClient(host)
      await api.put('/api/push/register', { pullToken: host.pullToken })
      await startAndroidDuty({
        serverUrl: host.url,
        fallbackUrl: host.fallbackUrl,
        authToken: host.token,
        pullToken: host.pullToken,
        hostName: host.name,
      })
    } catch { /* user can retry in ConnectModal */ }
  }, [])

  const clearHostData = () => {
    setInfo(null)
    setSessions([])
    setProjects([])
    setOfficials([])
    setSelectedSession(null)
    setSelectedOfficial(null)
    setConnError('')
  }

  const addHost = (host: HostProfile) => {
    const next = [host, ...hosts.filter((h) => h.url !== host.url)]
    setHosts(next)
    saveHosts(next)
    setActiveId(host.id)
    setActiveHostId(host.id)
    clearHostData()
    void syncAndroidDutyForHost(host)
  }

  const selectHost = (id: string) => {
    const target = hosts.find((h) => h.id === id)
    if (!target) return
    setActiveId(target.id)
    setActiveHostId(target.id)
    clearHostData()
    void syncAndroidDutyForHost(target)
  }

  const removeHost = (id: string) => {
    const next = hosts.filter((h) => h.id !== id)
    setHosts(next)
    saveHosts(next)
    const fallback = next[0] ?? null
    setActiveId(fallback?.id ?? null)
    if (fallback) {
      setActiveHostId(fallback.id)
      void syncAndroidDutyForHost(fallback)
    } else if (isNativeAndroid()) {
      void stopAndroidDuty()
    }
    clearHostData()
  }

  const hasDetail = Boolean(selectedSession || selectedOfficial)
  backStateRef.current = { connectOpen, newOpen, hasDetail }

  return (
    <div className="app-shell">
      <Sidebar
        hiddenOnMobile={hasDetail}
        hostName={activeHost?.name || '未连接电脑'}
        hosts={hosts}
        activeHostId={activeHost?.id ?? null}
        info={info}
        sessions={sessions}
        projects={projects}
        officials={officials}
        activeTab={activeTab}
        selectedId={selectedSession?.id ?? (selectedOfficial ? `${selectedOfficial.source}:${selectedOfficial.id}` : null)}
        onSelectHost={selectHost}
        onTabChange={setActiveTab}
        onSelectSession={(s) => { setSelectedOfficial(null); setSelectedSession(s) }}
        onSelectOfficial={(c) => { setSelectedSession(null); setSelectedOfficial(c) }}
        onNewTask={() => (client ? setNewOpen(true) : setConnectOpen(true))}
        onOpenConnect={() => setConnectOpen(true)}
        onRefreshInfo={() => client && void client.get<HubInfoResponse>('/api/info?refresh=1').then(setInfo)}
      />

      <main className={`main-pane ${!hasDetail ? 'mobile-hidden' : ''}`}>
        {!client ? (
          <div className="empty-hero">
            <div className="hero-icon"><Sparkles size={26} /></div>
            <h2 style={{ margin: 0, fontSize: 20 }}>欢迎使用 AGY Go</h2>
            <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
              扫码连接电脑端 Antigravity Sync Hub，在电脑与手机间实时同步对话与审批。
            </p>
            <button className="btn primary" style={{ marginTop: 6 }} onClick={() => setConnectOpen(true)}>
              <QrCode size={16} /> 扫码连接电脑
            </button>
          </div>
        ) : selectedSession ? (
          <ChatView
            client={client}
            session={selectedSession}
            models={info?.agy.models || []}
            availableEfforts={info?.agy.availableEfforts || []}
            allowBypass={Boolean(info?.allowBypassPermissions)}
            onBack={() => setSelectedSession(null)}
            onRename={async (id, title) => {
              const res = await client.patch<{ session: SessionSummary }>(`/api/sessions/${encodeURIComponent(id)}`, { title })
              setSelectedSession(res.session)
              void refreshAll()
            }}
            onDelete={async (id) => {
              await client.del(`/api/sessions/${encodeURIComponent(id)}`)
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
          <div className="empty-hero">
            <div className="hero-icon"><Sparkles size={26} /></div>
            {connError && <div className="pill red">{connError}</div>}
            <div style={{ fontSize: 19, fontWeight: 700, letterSpacing: '-0.01em' }}>AGY Go · 双端同步工作台</div>
            <div className="muted" style={{ fontSize: 13.5, lineHeight: 1.6 }}>
              {info?.agy.status === 'ready'
                ? `已连接 agy CLI ${info.agy.version || ''} · ${info.agy.models.length} 个可用模型`
                : info?.agy.status === 'login_required'
                  ? `检测到 agy CLI ${info.agy.version || ''}，请先在电脑终端执行 agy acp --login 完成 Google 登录`
                  : `反重力状态：${info?.agy.status || '检测中…'}`}
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', marginTop: 6 }}>
              <button className="btn primary" onClick={() => setNewOpen(true)}>
                <MessageSquarePlus size={15} /> 新建同步对话
              </button>
              <button className="btn" onClick={() => setConnectOpen(true)}>
                <Smartphone size={15} /> 手机扫码连接
              </button>
              {info?.agy.status !== 'ready' && (
                <button className="btn" onClick={() => client && void client.get<HubInfoResponse>('/api/info?refresh=1').then(setInfo)}>
                  <RefreshCw size={15} /> 刷新状态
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
          availableEfforts={info?.agy.availableEfforts || []}
          allowBypass={Boolean(info?.allowBypassPermissions)}
          onCreated={(s) => { setSelectedOfficial(null); setActiveTab('sync'); setSelectedSession(s); void refreshAll() }}
          onClose={() => setNewOpen(false)}
        />
      )}
      {connectOpen && (
        <ConnectModal
          client={client}
          info={info}
          hosts={hosts}
          activeHostId={activeHost?.id ?? null}
          onAddHost={addHost}
          onSelectHost={selectHost}
          onRemoveHost={removeHost}
          onRefreshInfo={() => void refreshAll()}
          onClose={() => setConnectOpen(false)}
        />
      )}
    </div>
  )
}
