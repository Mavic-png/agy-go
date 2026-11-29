import type { WsClientMessage, WsServerMessage } from '@agy-go/protocol'
import type { HostProfile } from './connection'

export class ApiClient {
  private activeBaseUrl: string

  constructor(readonly host: HostProfile) {
    this.activeBaseUrl = host.url
  }

  get currentUrl(): string {
    return this.activeBaseUrl
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.host.token) h.Authorization = `Bearer ${this.host.token}`
    return h
  }

  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 15_000): Promise<Response> {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      return await fetch(url, { ...init, signal: init.signal ?? ctrl.signal })
    } finally {
      clearTimeout(timer)
    }
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const opts: RequestInit = {
      ...init,
      headers: { ...this.headers(), ...(init.headers as Record<string, string> | undefined) },
    }
    const candidates = [this.activeBaseUrl, this.host.url, this.host.fallbackUrl]
      .filter((u): u is string => Boolean(u && /^https?:\/\//i.test(u)))
      .filter((u, idx, arr) => arr.indexOf(u) === idx)

    let lastErr: unknown = null
    for (const base of candidates) {
      try {
        const res = await this.fetchWithTimeout(`${base}${path}`, opts)
        this.activeBaseUrl = base
        const text = await res.text()
        const data = text ? JSON.parse(text) : {}
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
        return data as T
      } catch (err) {
        // Only fail over on network / abort errors, not 4xx/5xx API responses
        if (err instanceof Error && !/Failed to fetch|NetworkError|AbortError|Load failed|fetch/i.test(`${err.name} ${err.message}`)) {
          throw err
        }
        lastErr = err
      }
    }
    throw (lastErr instanceof Error ? lastErr : new Error('网络连接失败'))
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'GET' })
  }

  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : '{}' })
  }

  put<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, { method: 'PUT', body: body ? JSON.stringify(body) : '{}' })
  }

  patch<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, { method: 'PATCH', body: body ? JSON.stringify(body) : '{}' })
  }

  del<T>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'DELETE', body: '{}' })
  }

  async wsUrlWithTicket(path: string, params: Record<string, string | number | undefined> = {}): Promise<string> {
    let ticket: string | undefined
    if (this.host.token) {
      const res = await this.post<{ ticket: string }>('/api/ws-ticket')
      ticket = res.ticket
    }
    const u = new URL(this.activeBaseUrl)
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
    u.pathname = path
    if (ticket) u.searchParams.set('ticket', ticket)
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) u.searchParams.set(k, String(v))
    }
    return u.toString()
  }
}

export class ReconnectingSocket {
  private ws: WebSocket | null = null
  private closed = false
  private retryMs = 1000
  private timer: ReturnType<typeof setTimeout> | null = null
  private pingInterval: ReturnType<typeof setInterval> | null = null
  private pongTimeout: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly getUrl: () => Promise<string> | string,
    private readonly onMessage: (msg: WsServerMessage) => void,
    private readonly onStatus?: (connected: boolean) => void,
  ) {
    void this.connect()
  }

  private clearHeartbeat(): void {
    if (this.pingInterval) { clearInterval(this.pingInterval); this.pingInterval = null }
    if (this.pongTimeout) { clearTimeout(this.pongTimeout); this.pongTimeout = null }
  }

  private startHeartbeat(ws: WebSocket): void {
    this.clearHeartbeat()
    this.pingInterval = setInterval(() => {
      if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return
      try {
        ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }))
        if (this.pongTimeout) clearTimeout(this.pongTimeout)
        this.pongTimeout = setTimeout(() => {
          if (this.ws === ws) {
            try { ws.close() } catch { /* ignore */ }
          }
        }, 10_000)
      } catch {
        try { ws.close() } catch { /* ignore */ }
      }
    }, 30_000)
  }

  private scheduleReconnect(): void {
    if (this.closed) return
    this.timer = setTimeout(() => void this.connect(), this.retryMs)
    this.retryMs = Math.min(this.retryMs * 1.8, 12_000)
  }

  private async connect(): Promise<void> {
    if (this.closed) return
    let url: string
    try {
      url = await this.getUrl()
    } catch {
      this.onStatus?.(false)
      this.scheduleReconnect()
      return
    }
    if (this.closed) return
    const ws = new WebSocket(url)
    this.ws = ws
    ws.onopen = () => {
      this.retryMs = 1000
      this.onStatus?.(true)
      this.startHeartbeat(ws)
    }
    ws.onmessage = (e) => {
      if (this.pongTimeout) { clearTimeout(this.pongTimeout); this.pongTimeout = null }
      try { this.onMessage(JSON.parse(String(e.data)) as WsServerMessage) } catch { /* ignore */ }
    }
    ws.onclose = () => {
      this.clearHeartbeat()
      this.onStatus?.(false)
      this.scheduleReconnect()
    }
    ws.onerror = () => { ws.close() }
  }

  send(msg: WsClientMessage): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false
    this.ws.send(JSON.stringify(msg))
    return true
  }

  close(): void {
    this.closed = true
    this.clearHeartbeat()
    if (this.timer) clearTimeout(this.timer)
    this.ws?.close()
  }
}
