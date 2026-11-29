import { isNativeAndroid } from './nativeBridge'

export interface HostProfile {
  id: string
  name: string
  url: string
  token: string
  pullToken: string
  fallbackUrl?: string
}

const STORAGE_KEY = 'agy_go_hosts_v1'
const ACTIVE_KEY = 'agy_go_active_host_v1'

function randomPullToken(): string {
  const arr = new Uint8Array(24)
  crypto.getRandomValues(arr)
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function isLocalWebHost(): boolean {
  if (isNativeAndroid()) return false
  const h = window.location.hostname
  return h === '127.0.0.1' || h === 'localhost' || h === '::1'
}

export function loadHosts(): HostProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as HostProfile[]) : []
    if (Array.isArray(parsed) && parsed.length > 0) return parsed
  } catch { /* ignore */ }
  if (!isNativeAndroid() && window.location.origin.startsWith('http')) {
    return [
      {
        id: 'current-web',
        name: isLocalWebHost() ? '本机电脑' : window.location.hostname,
        url: window.location.origin,
        token: '',
        pullToken: randomPullToken(),
      },
    ]
  }
  return []
}

export function saveHosts(hosts: HostProfile[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(hosts))
}

export function getActiveHostId(hosts: HostProfile[]): string | null {
  const saved = localStorage.getItem(ACTIVE_KEY)
  if (saved && hosts.some((h) => h.id === saved)) return saved
  return hosts[0]?.id ?? null
}

export function setActiveHostId(id: string): void {
  localStorage.setItem(ACTIVE_KEY, id)
}

export function createHostProfile(opts: { name: string; url: string; token: string; fallbackUrl?: string }): HostProfile {
  return {
    id: crypto.randomUUID?.() || `host-${Date.now()}`,
    name: opts.name.trim() || '我的电脑',
    url: opts.url.trim().replace(/\/+$/, ''),
    token: opts.token.trim(),
    pullToken: randomPullToken(),
    fallbackUrl: opts.fallbackUrl?.trim().replace(/\/+$/, ''),
  }
}

export function parseQrPayload(raw: string): {
  hostName?: string
  lanUrl?: string
  tunnelUrl?: string
  pairSecret?: string
  token?: string
} | null {
  const s = raw.trim()
  if (!s) return null
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s) as Record<string, unknown>
      return {
        hostName: typeof o.hostName === 'string' ? o.hostName : undefined,
        lanUrl: typeof o.lanUrl === 'string' ? o.lanUrl : typeof o.url === 'string' ? o.url : undefined,
        tunnelUrl: typeof o.tunnelUrl === 'string' ? o.tunnelUrl : undefined,
        pairSecret: typeof o.pairSecret === 'string' ? o.pairSecret : undefined,
        token: typeof o.token === 'string' ? o.token : undefined,
      }
    } catch { return null }
  }
  if (/^https?:\/\//i.test(s)) {
    const u = new URL(s)
    return {
      lanUrl: u.origin,
      token: u.searchParams.get('token') || undefined,
      pairSecret: u.searchParams.get('pair') || undefined,
    }
  }
  return null
}
