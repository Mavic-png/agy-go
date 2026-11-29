import { useEffect, useState } from 'react'
import type { HubInfoResponse } from '@agy-go/protocol'
import type { ApiClient } from '../lib/api'
import { createHostProfile, parseQrPayload, type HostProfile } from '../lib/connection'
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
  onAddHost: (host: HostProfile) => void
  onRefreshInfo: () => void
  onClose: () => void
}

export function ConnectModal({ client, info, onAddHost, onRefreshInfo, onClose }: Props) {
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [lanToken, setLanToken] = useState('')
  const [manualUrl, setManualUrl] = useState('')
  const [manualToken, setManualToken] = useState('')
  const [tunnelToken, setTunnelToken] = useState('')
  const [dutyRunning, setDutyRunning] = useState(false)
  const [msg, setMsg] = useState('')
  const native = isNativeAndroid()

  useEffect(() => {
    if (!native && client) {
      client
        .post<{ qrDataUrl: string; lanToken: string }>('/api/pair/offer')
        .then((res) => { setQrDataUrl(res.qrDataUrl); setLanToken(res.lanToken) })
        .catch(() => {})
    }
    if (native) {
      void getAndroidDutyStatus().then((s) => setDutyRunning(s.running))
    }
  }, [client, native])

  const connectFromQrText = async (raw: string) => {
    const parsed = parseQrPayload(raw)
    if (!parsed) { setMsg('无法识别二维码内容'); return }
    const targetUrl = parsed.tunnelUrl || parsed.lanUrl || ''
    if (!targetUrl) { setMsg('二维码缺少电脑地址'); return }
    if (parsed.pairSecret) {
      try {
        const res = await fetch(`${targetUrl}/api/pair/claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pairSecret: parsed.pairSecret, name: 'Android 手机', platform: 'android' }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || '配对失败')
        const profile = createHostProfile({
          name: data.hostName || parsed.hostName || '我的电脑',
          url: targetUrl,
          token: data.token,
          fallbackUrl: parsed.lanUrl !== targetUrl ? parsed.lanUrl : undefined,
        })
        onAddHost(profile)
        onClose()
      } catch (err) {
        setMsg(err instanceof Error ? err.message : '配对失败')
      }
      return
    }
    onAddHost(createHostProfile({ name: parsed.hostName || '我的电脑', url: targetUrl, token: parsed.token || '' }))
    onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="topbar">
          <div className="topbar-title">{native ? '连接电脑 & 后台值守' : '手机扫码连接 & 外网穿透'}</div>
          <button className="btn sm" onClick={onClose}>关闭</button>
        </div>
        <div className="scroll" style={{ padding: 14 }}>
          {msg && <div className="pill amber" style={{ marginBottom: 10 }}>{msg}</div>}

          {native ? (
            <>
              <div className="card">
                <div style={{ fontWeight: 600, marginBottom: 8 }}>扫码配对电脑</div>
                <button
                  className="btn primary"
                  style={{ width: '100%' }}
                  onClick={async () => {
                    const scanned = await scanAndroidQr()
                    if (scanned) await connectFromQrText(scanned)
                  }}
                >
                  📷 扫描电脑端 AGY Go 二维码
                </button>
              </div>
              <div className="card">
                <div style={{ fontWeight: 600, marginBottom: 8 }}>手动输入（局域网 / Tailscale / Cloudflare）</div>
                <input className="input" placeholder="http://192.168.x.x:17480 或 https://..." value={manualUrl} onChange={(e) => setManualUrl(e.target.value)} style={{ marginBottom: 8 }} />
                <input className="input" placeholder="令牌或粘贴二维码 JSON" value={manualToken} onChange={(e) => setManualToken(e.target.value)} style={{ marginBottom: 8 }} />
                <button
                  className="btn primary"
                  onClick={() => {
                    if (manualToken.trim().startsWith('{')) void connectFromQrText(manualToken)
                    else if (manualUrl.trim()) { onAddHost(createHostProfile({ name: '我的电脑', url: manualUrl, token: manualToken })); onClose() }
                  }}
                >
                  保存并连接
                </button>
              </div>
              {client && (
                <div className="card">
                  <div style={{ fontWeight: 600, marginBottom: 6 }}>免 GMS 后台通知值守（支持国产 ROM）</div>
                  <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
                    状态：{dutyRunning ? '🟢 正在值守（25 秒长轮询）' : '⚪ 未开启'}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button
                      className="btn sm primary"
                      onClick={async () => {
                        await client.put('/api/push/register', { pullToken: client.host.pullToken })
                        const ok = await startAndroidDuty({
                          serverUrl: client.host.url,
                          authToken: client.host.token,
                          pullToken: client.host.pullToken,
                          hostName: client.host.name,
                        })
                        setDutyRunning(ok)
                        setMsg(ok ? '已开启通知栏值守服务' : '启动值守服务失败')
                      }}
                    >
                      开启值守
                    </button>
                    <button className="btn sm" onClick={async () => { await stopAndroidDuty(); setDutyRunning(false) }}>停止</button>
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
                  局域网：{info?.lanUrls[0] || '未检测到'}<br />
                  {info?.tunnelUrl ? `外网隧道：${info.tunnelUrl}` : '外网隧道：未开启'}<br />
                  令牌：{lanToken}
                </div>
              </div>
              <div className="card">
                <div style={{ fontWeight: 600, marginBottom: 6 }}>Cloudflare Tunnel 外出穿透（可选）</div>
                <input className="input" placeholder="留空使用免账号快速隧道，或填入 Named Tunnel Token" value={tunnelToken} onChange={(e) => setTunnelToken(e.target.value)} style={{ marginBottom: 8 }} />
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn sm primary" onClick={async () => {
                    if (!client) return
                    setMsg('正在启动 Cloudflare 隧道…')
                    const res = await client.post<{ status: string; url?: string; error?: string }>('/api/tunnel/start', { token: tunnelToken.trim() || undefined })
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
