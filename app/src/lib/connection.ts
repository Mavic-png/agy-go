import { isNativeAndroid } from './nativeBridge'
import { randomPullToken, type HostProfile } from './hostProfile'

export { createHostProfile, parseQrPayload, type HostProfile } from './hostProfile'

const STORAGE_KEY = 'agy_go_hosts_v1'
const ACTIVE_KEY = 'agy_go_active_host_v1'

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
