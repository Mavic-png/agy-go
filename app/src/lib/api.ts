import type { WsClientMessage, WsServerMessage } from '@agy-go/protocol'
import type { HostProfile } from './connection'

export class ApiClient {
  constructor(readonly host: HostProfile) {}

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.host.token) h.Authorization = `Bearer ${this.host.token}`
    return h
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${this.host.url}${path}`, {
      ...init,
      headers: { ...this.headers(), ...(init.headers as Record<string, string> | undefined) },
    })
    const text = await res.text()
    const data = text ? JSON.parse(text) : {}
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
    return data as T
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

  del<T>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'DELETE' })
  }

  wsUrl(path: string, params: Record<string, string | number | undefined> = {}): string {
    const u = new URL(this.host.url)
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
    u.pathname = path
    if (this.host.token) u.searchParams.set('token', this.host.token)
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

  constructor(
    private readonly getUrl: () => string,
    private readonly onMessage: (msg: WsServerMessage) => void,
    private readonly onStatus?: (connected: boolean) => void,
  ) {
    this.connect()
  }

  private connect(): void {
    if (this.closed) return
    const ws = new WebSocket(this.getUrl())
    this.ws = ws
    ws.onopen = () => {
      this.retryMs = 1000
      this.onStatus?.(true)
    }
    ws.onmessage = (e) => {
      try { this.onMessage(JSON.parse(String(e.data)) as WsServerMessage) } catch { /* ignore */ }
    }
    ws.onclose = () => {
      this.onStatus?.(false)
      if (this.closed) return
      this.timer = setTimeout(() => this.connect(), this.retryMs)
      this.retryMs = Math.min(this.retryMs * 1.8, 12_000)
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
    if (this.timer) clearTimeout(this.timer)
    this.ws?.close()
  }
}
