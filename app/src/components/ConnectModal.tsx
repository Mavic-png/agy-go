import { useEffect, useState } from 'react'
import {
  BellRing,
  Globe,
  Laptop,
  Link2,
  QrCode,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import type { HubInfoResponse, PairedDevice } from '@agy-go/protocol'
import type { ApiClient } from '../lib/api'
import { createHostProfile, isLocalWebHost, parseQrPayload, type HostProfile } from '../lib/connection'
import {
  getAndroidDutyStatus,
  isNativeAndroid,
  requestAndroidBatteryExemption,
  scanAndroidQr,
  startAndroidDuty,
  stopAndroidDuty,
} from '../lib/nativeBridge'

interface Props {
  client: ApiClient | null
  info: HubInfoResponse | null
  hosts: HostProfile[]
  activeHostId: string | null
  onAddHost: (host: HostProfile) => void
  onSelectHost: (id: string) => void
  onRemoveHost: (id: string) => void
  onRefreshInfo: () => void
  onClose: () => void
}

export function ConnectModal({
  client,
  info,
  hosts,
  activeHostId,
  onAddHost,
  onSelectHost,
  onRemoveHost,
  onRefreshInfo,
  onClose,
}: Props) {
  const native = isNativeAndroid()
  const isRemoteClient = native || !isLocalWebHost()
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [lanToken, setLanToken] = useState('')
  const [devices, setDevices] = useState<PairedDevice[]>([])
  const [manualUrl, setManualUrl] = useState(() => (!native && window.location.origin.startsWith('http') ? window.location.origin : ''))
  const [manualToken, setManualToken] = useState('')
  const [tunnelToken, setTunnelToken] = useState('')
  const [tunnelPublicUrl, setTunnelPublicUrl] = useState('')
  const [dutyStatus, setDutyStatus] = useState<{ running: boolean; lastPollAt?: number; lastError?: string }>({ running: false })
  const [pendingHost, setPendingHost] = useState<HostProfile | null>(null)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    if (!isRemoteClient && client) {
      client
        .post<{ qrDataUrl: string; lanToken: string }>('/api/pair/offer')
        .then((res) => { setQrDataUrl(res.qrDataUrl); setLanToken(res.lanToken) })
        .catch(() => {})
      const loadDevices = () => {
        client
          .get<{ devices: PairedDevice[] }>('/api/devices')
          .then((res) => setDevices(res.devices))
          .catch(() => {})
      }
      loadDevices()
      const t = setInterval(loadDevices, 2000)
      return () => clearInterval(t)
    }
    if (native) {
      const loadDuty = () => void getAndroidDutyStatus().then(setDutyStatus)
      loadDuty()
      const t = setInterval(loadDuty, 3000)
      return () => clearInterval(t)
    }
  }, [client, isRemoteClient, native])

  useEffect(() => {
    if (!pendingHost) return
    const urls = [pendingHost.url, pendingHost.fallbackUrl].filter((u): u is string => Boolean(u))
    const t = setInterval(async () => {
      for (const base of urls) {
        try {
          const res = await fetch(`${base}/api/pair/check`, {
            headers: { Authorization: `Bearer ${pendingHost.token}` },
          })
          if (!res.ok) continue
          const data = (await res.json()) as { found?: boolean; approved?: boolean }
          if (data.approved) {
            onAddHost({ ...pendingHost, url: base, fallbackUrl: urls.find((u) => u !== base) })
            setPendingHost(null)
            onClose()
          } else if (data.found === false) {
            setPendingHost(null)
            setMsg('电脑端已拒绝或撤销此次配对')
          }
          return
        } catch { /* try fallback */ }
      }
    }, 1500)
    return () => clearInterval(t)
  }, [pendingHost, onAddHost, onClose])

  const connectFromQrText = async (raw: string) => {
    const parsed = parseQrPayload(raw)
    if (!parsed) { setMsg('无法识别二维码内容'); return }
    const candidates = [parsed.tunnelUrl, parsed.lanUrl, ...(parsed.lanUrls || [])]
      .filter((u): u is string => Boolean(u))
      .filter((u, idx, arr) => arr.indexOf(u) === idx)
    if (candidates.length === 0) { setMsg('二维码缺少电脑地址'); return }

    if (parsed.pairSecret) {
      let lastError = '配对失败'
      setMsg(`正在连接电脑（共 ${candidates.length} 个候选地址）…`)
      for (const base of candidates) {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 5_000)
        try {
          const res = await fetch(`${base}/api/pair/claim`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal,
            body: JSON.stringify({
              pairSecret: parsed.pairSecret,
              name: native ? 'Android 手机' : '远程浏览器',
              platform: native ? 'android' : 'web',
            }),
          })
          const data = await res.json()
          if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
          const profile = createHostProfile({
            name: data.hostName || parsed.hostName || '我的电脑',
            url: base,
            token: data.token,
            fallbackUrl: candidates.find((u) => u !== base),
          })
          if (data.device?.approved) {
            onAddHost(profile)
            onClose()
          } else {
            setPendingHost(profile)
            setMsg('请求已发送！请在电脑端「连接」面板点击「批准」确认此设备…')
          }
          return
        } catch (err) {
          const rawErr = err instanceof Error ? err.message : '配对失败'
          lastError = /Failed to fetch|abort|Network/i.test(rawErr)
            ? `无法连接 ${candidates.join(' / ')}：请确认电脑防火墙已放行 17480 端口，且手机 VPN 已绕过局域网`
            : rawErr
        } finally {
          clearTimeout(timer)
        }
      }
      setMsg(lastError)
      return
    }
    const primary = candidates[0]!
    onAddHost(createHostProfile({
      name: parsed.hostName || '我的电脑',
      url: primary,
      token: parsed.token || '',
      fallbackUrl: candidates.find((u) => u !== primary),
    }))
    onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="topbar">
          <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Link2 size={16} style={{ color: 'var(--brand)' }} />
            <span>{native ? '连接电脑 & 后台值守' : isRemoteClient ? '连接电脑主机' : '手机扫码连接 & 外网穿透'}</span>
          </div>
          <button className="btn ghost icon" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </div>
        <div className="scroll" style={{ padding: 16 }}>
          {msg && (
            <div className="card callout-warn" style={{ padding: '10px 12px', fontSize: 12.5, lineHeight: 1.5, marginBottom: 12 }}>
              {msg}
            </div>
          )}

          {isRemoteClient ? (
            <>
              {hosts.length > 0 && (
                <div className="card">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, marginBottom: 10 }}>
                    <Laptop size={15} style={{ color: 'var(--brand)' }} /> 已保存电脑 ({hosts.length})
                  </div>
                  {hosts.map((h) => {
                    const isCur = h.id === activeHostId
                    return (
                      <div key={h.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderTop: '1px solid var(--border)' }}>
                        <span className={`brand-orb ${isCur ? 'ok' : ''}`} style={{ opacity: isCur ? 1 : 0.25 }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 13.5, fontWeight: 600 }}>{h.name}</div>
                          <div className="mono muted" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {h.url}{h.fallbackUrl ? ` · 备:${h.fallbackUrl}` : ''}
                          </div>
                        </div>
                        {!isCur && (
                          <button className="btn sm primary" onClick={() => { onSelectHost(h.id); onClose() }}>切换</button>
                        )}
                        <button className="btn ghost icon" onClick={() => onRemoveHost(h.id)} aria-label="删除主机">
                          <Trash2 size={15} style={{ color: 'var(--red)' }} />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
              {native && (
                <div className="card">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, marginBottom: 10 }}>
                    <QrCode size={15} style={{ color: 'var(--brand)' }} /> 扫码配对电脑
                  </div>
                  <button
                    className="btn primary"
                    style={{ width: '100%', padding: '11px 16px' }}
                    onClick={async () => {
                      const scanned = await scanAndroidQr()
                      if (scanned) await connectFromQrText(scanned)
                    }}
                  >
                    <QrCode size={16} /> 扫描电脑端 AGY Go 二维码
                  </button>
                </div>
              )}
              <div className="card">
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, marginBottom: 10 }}>
                  <Globe size={15} style={{ color: 'var(--blue)' }} /> 手动输入（局域网 / Tailscale / 隧道）
                </div>
                <input className="input" placeholder="http://192.168.x.x:17480 或 https://..." value={manualUrl} onChange={(e) => setManualUrl(e.target.value)} style={{ marginBottom: 8 }} />
                <input className="input" placeholder="令牌或粘贴二维码 JSON" value={manualToken} onChange={(e) => setManualToken(e.target.value)} style={{ marginBottom: 10 }} />
                <button
                  className="btn primary"
                  style={{ width: '100%' }}
                  onClick={() => {
                    if (manualToken.trim().startsWith('{')) void connectFromQrText(manualToken)
                    else if (manualUrl.trim()) { onAddHost(createHostProfile({ name: '我的电脑', url: manualUrl, token: manualToken })); onClose() }
                  }}
                >
                  保存并连接
                </button>
              </div>
              {native && client && (
                <div className="card">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, marginBottom: 8 }}>
                    <BellRing size={15} style={{ color: 'var(--green)' }} /> 免 GMS 后台通知值守
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                    <span className={`pill ${dutyStatus.running ? 'green' : ''}`}>
                      {dutyStatus.running ? '正在值守 · 25s 长轮询' : '未开启'}
                    </span>
                    {dutyStatus.lastPollAt ? (
                      <span className="muted" style={{ fontSize: 11.5 }}>
                        心跳 {new Date(dutyStatus.lastPollAt).toLocaleTimeString()}
                      </span>
                    ) : null}
                  </div>
                  {dutyStatus.lastError && (
                    <div className="pill red" style={{ marginBottom: 10, whiteSpace: 'normal', borderRadius: 10 }}>
                      {dutyStatus.lastError}
                    </div>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button
                      className="btn sm primary"
                      onClick={async () => {
                        try {
                          await client.put('/api/push/register', { pullToken: client.host.pullToken })
                          const res = await startAndroidDuty({
                            serverUrl: client.host.url,
                            fallbackUrl: client.host.fallbackUrl,
                            authToken: client.host.token,
                            pullToken: client.host.pullToken,
                            hostName: client.host.name,
                          })
                          setDutyStatus((prev) => ({ ...prev, running: res.ok, lastError: res.error }))
                          setMsg(res.ok ? '已开启通知栏值守服务' : (res.error || '启动值守服务失败'))
                        } catch (err) {
                          setMsg(err instanceof Error ? err.message : '开启值守失败')
                        }
                      }}
                    >
                      开启值守
                    </button>
                    <button className="btn sm" onClick={async () => { await stopAndroidDuty(); setDutyStatus({ running: false }) }}>停止</button>
                    <button className="btn sm" onClick={() => void requestAndroidBatteryExemption()}>允许后台运行</button>
                    <button className="btn sm" onClick={() => void client.post('/api/push/test').then(() => setMsg('已发送测试通知'))}>发测试通知</button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="card" style={{ textAlign: 'center' }}>
                <div style={{ fontWeight: 600, marginBottom: 8 }}>用安卓 AGY Go App 扫码连接此电脑</div>
                {qrDataUrl && <img src={qrDataUrl} alt="配对二维码" style={{ width: 210, height: 210, borderRadius: 12 }} />}
                <div className="mono muted" style={{ fontSize: 11.5, marginTop: 8 }}>
                  局域网：{info?.lanUrls.length ? info.lanUrls.join(' / ') : '未检测到'}<br />
                  {info?.tunnelUrl ? `外网隧道：${info.tunnelUrl}` : '外网隧道：未开启'}<br />
                  令牌：{lanToken}
                </div>
              </div>
              <div className="card">
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, marginBottom: 8 }}>
                  <ShieldCheck size={15} style={{ color: 'var(--green)' }} /> 设备配对审核与管理 ({devices.length})
                </div>
                {devices.length === 0 && <div className="muted" style={{ fontSize: 12 }}>暂无已配对或待批准设备。</div>}
                {devices.map((d) => (
                  <div key={d.deviceId} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '1px solid var(--border)' }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>{d.name}</div>
                      <div className="muted" style={{ fontSize: 11 }}>{d.approved ? '已授权' : '待批准'} · {d.platform}</div>
                    </div>
                    {!d.approved && (
                      <button
                        className="btn sm primary"
                        onClick={async () => {
                          if (!client) return
                          await client.post(`/api/devices/${encodeURIComponent(d.deviceId)}/approve`)
                          setDevices((prev) => prev.map((x) => x.deviceId === d.deviceId ? { ...x, approved: true } : x))
                        }}
                      >
                        批准
                      </button>
                    )}
                    <button
                      className="btn sm danger"
                      onClick={async () => {
                        if (!client) return
                        await client.del(`/api/devices/${encodeURIComponent(d.deviceId)}`)
                        setDevices((prev) => prev.filter((x) => x.deviceId !== d.deviceId))
                      }}
                    >
                      吊销
                    </button>
                  </div>
                ))}
              </div>
              <div className="card">
                <div style={{ fontWeight: 600, marginBottom: 6 }}>Cloudflare Tunnel 外出穿透（可选）</div>
                <input className="input" placeholder="留空使用免账号快速隧道，或填入 Named Tunnel Token" value={tunnelToken} onChange={(e) => setTunnelToken(e.target.value)} style={{ marginBottom: 8 }} />
                {tunnelToken.trim() && (
                  <input
                    className="input"
                    placeholder="绑定的公网域名（如 https://agy.example.com，将写入二维码）"
                    value={tunnelPublicUrl}
                    onChange={(e) => setTunnelPublicUrl(e.target.value)}
                    style={{ marginBottom: 8 }}
                  />
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn sm primary" onClick={async () => {
                    if (!client) return
                    setMsg('正在启动 Cloudflare 隧道…')
                    const res = await client.post<{ status: string; url?: string; error?: string }>('/api/tunnel/start', {
                      token: tunnelToken.trim() || undefined,
                      publicUrl: tunnelPublicUrl.trim() || undefined,
                    })
                    setMsg(res.url ? `外网隧道已就绪: ${res.url}` : res.error || res.status)
                    onRefreshInfo()
                  }}>开启外网穿透</button>
                  <button className="btn sm" onClick={async () => { if (!client) return; await client.post('/api/tunnel/stop'); setMsg('已关闭外网隧道'); onRefreshInfo() }}>关闭</button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
