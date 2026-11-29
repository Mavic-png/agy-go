export interface HostProfile {
  id: string
  name: string
  url: string
  token: string
  pullToken: string
  fallbackUrl?: string
}

export function randomPullToken(): string {
  const arr = new Uint8Array(24)
  crypto.getRandomValues(arr)
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function createHostProfile(opts: {
  name: string
  url: string
  token: string
  fallbackUrl?: string
}): HostProfile {
  return {
    id: crypto.randomUUID?.() || `host-${Date.now()}`,
    name: opts.name.trim() || '我的电脑',
    url: opts.url.trim().replace(/\/+$/, ''),
    token: opts.token.trim(),
    pullToken: randomPullToken(),
    fallbackUrl: opts.fallbackUrl?.trim().replace(/\/+$/, '') || undefined,
  }
}

export function parseQrPayload(raw: string): {
  hostName?: string
  lanUrl?: string
  lanUrls?: string[]
  tunnelUrl?: string
  pairSecret?: string
  token?: string
} | null {
  const s = raw.trim()
  if (!s) return null
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s) as Record<string, unknown>
      const lanUrls = Array.isArray(o.lanUrls)
        ? o.lanUrls.filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u))
        : undefined
      return {
        hostName: typeof o.hostName === 'string' ? o.hostName : undefined,
        lanUrl: typeof o.lanUrl === 'string' ? o.lanUrl : typeof o.url === 'string' ? o.url : undefined,
        lanUrls: lanUrls && lanUrls.length > 0 ? lanUrls : undefined,
        tunnelUrl: typeof o.tunnelUrl === 'string' ? o.tunnelUrl : undefined,
        pairSecret: typeof o.pairSecret === 'string' ? o.pairSecret : undefined,
        token: typeof o.token === 'string' ? o.token : undefined,
      }
    } catch {
      return null
    }
  }
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s)
      return {
        lanUrl: u.origin,
        token: u.searchParams.get('token') || undefined,
        pairSecret: u.searchParams.get('pair') || undefined,
      }
    } catch {
      return null
    }
  }
  return null
}
