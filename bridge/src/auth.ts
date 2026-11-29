import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import type { PairedDevice, PairingOffer } from '@agy-go/protocol'
import { DATA_DIR, readJsonFile, writeJsonAtomic } from './config.js'

interface StoredDevice extends PairedDevice {
  tokenHash: string
  /** Legacy plaintext field migrated to tokenHash on load */
  token?: string
}

interface AuthStore {
  lanToken: string
  devices: StoredDevice[]
}

interface PendingPair {
  secret: string
  expiresAtMs: number
  expiresAt: string
}

interface WsTicketEntry {
  expiresAtMs: number
  deviceId?: string
}

const AUTH_FILE = join(DATA_DIR, 'auth.json')
const PAIR_TTL_MS = 5 * 60_000
const DEVICE_TTL_MS = 30 * 24 * 60 * 60_000
const WS_TICKET_TTL_MS = 15_000
const LOOPBACK_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\]|::1)(:\d+)?$/i
const PRIVATE_OR_TAILSCALE_IP_RE =
  /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'cf-connecting-ip', 'x-real-ip']

function sha256Hex(v: string): string {
  return createHash('sha256').update(v, 'utf8').digest('hex')
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

function isLoopbackSocket(req: IncomingMessage): boolean {
  const addr = req.socket.remoteAddress || ''
  if (addr !== '127.0.0.1' && addr !== '::1' && addr !== '::ffff:127.0.0.1') return false
  return !PROXY_HEADERS.some((h) => Boolean(req.headers[h]))
}

export function isLoopbackHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader || typeof hostHeader !== 'string') return false
  return LOOPBACK_HOST_RE.test(hostHeader.trim())
}

function isTrustedLoopbackOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true
  try {
    const u = new URL(origin)
    const h = u.hostname.toLowerCase()
    if (h !== '127.0.0.1' && h !== 'localhost' && h !== '[::1]' && h !== '::1') return false
    const originPort = u.port || (u.protocol === 'https:' ? '443' : '80')
    const trimmedHost = (hostHeader || '').trim()
    const hostPortMatch = trimmedHost.startsWith('[')
      ? trimmedHost.match(/\]:(\d+)$/)
      : trimmedHost.includes('::')
        ? null
        : trimmedHost.match(/:(\d+)$/)
    const hostPort = hostPortMatch ? hostPortMatch[1]! : '80'
    return originPort === hostPort || originPort === '5173'
  } catch {
    return false
  }
}

export function resolveAllowedCorsOrigin(req: IncomingMessage, tunnelUrl?: string | null): string | null {
  const origin = req.headers.origin
  if (!origin || typeof origin !== 'string') return null
  if (origin === 'capacitor://localhost' || origin === 'http://localhost' || origin === 'https://localhost') {
    return origin
  }
  if (tunnelUrl) {
    try {
      if (new URL(origin).origin === new URL(tunnelUrl).origin) return origin
    } catch { /* ignore */ }
  }
  try {
    const u = new URL(origin)
    const h = u.hostname.toLowerCase()
    if (h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]') return origin
    if (PRIVATE_OR_TAILSCALE_IP_RE.test(h)) return origin
    if (req.headers.host && u.host.toLowerCase() === req.headers.host.trim().toLowerCase() && !isLoopbackSocket(req)) {
      return origin
    }
  } catch { /* ignore */ }
  return null
}

export class AuthManager {
  private store: AuthStore
  private pendingPairs = new Map<string, PendingPair>()
  private wsTickets = new Map<string, WsTicketEntry>()

  constructor() {
    const loaded = readJsonFile<Partial<AuthStore>>(AUTH_FILE, {})
    const rawDevices = Array.isArray(loaded.devices) ? loaded.devices : []
    const migrated: StoredDevice[] = rawDevices
      .filter((d): d is StoredDevice => Boolean(d && typeof d.deviceId === 'string'))
      .map((d) => {
        const tokenHash = typeof d.tokenHash === 'string' && d.tokenHash.length === 64
          ? d.tokenHash
          : (typeof d.token === 'string' && d.token ? sha256Hex(d.token) : '')
        const { token: _legacy, ...rest } = d
        return { ...rest, tokenHash }
      })
      .filter((d) => d.tokenHash.length === 64)
    this.store = {
      lanToken: typeof loaded.lanToken === 'string' && loaded.lanToken.length >= 16
        ? loaded.lanToken
        : randomBytes(24).toString('base64url'),
      devices: migrated,
    }
    this.save()
  }

  private save(): void {
    writeJsonAtomic(AUTH_FILE, this.store, 0o600)
  }

  getLanToken(): string {
    return this.store.lanToken
  }

  rotateLanToken(): string {
    this.store.lanToken = randomBytes(24).toString('base64url')
    this.save()
    return this.store.lanToken
  }

  isDirectLoopback(req: IncomingMessage): boolean {
    if (!isLoopbackSocket(req)) return false
    if (!isLoopbackHostHeader(req.headers.host)) return false
    return isTrustedLoopbackOrigin(req.headers.origin, req.headers.host)
  }

  createPairingOffer(
    lanUrl: string,
    tunnelUrl: string | null | undefined,
    hostName: string,
    altLanUrls?: string[],
  ): PairingOffer {
    const now = Date.now()
    for (const [k, v] of this.pendingPairs) {
      if (v.expiresAtMs <= now) this.pendingPairs.delete(k)
    }
    const secret = randomBytes(18).toString('base64url')
    const expiresAtMs = now + PAIR_TTL_MS
    const expiresAt = new Date(expiresAtMs).toISOString()
    this.pendingPairs.set(secret, { secret, expiresAtMs, expiresAt })
    const allLan = [lanUrl, ...(altLanUrls || [])].filter((u, i, a) => Boolean(u) && a.indexOf(u) === i)
    const qrPayload = JSON.stringify({
      type: 'agy-go-pair',
      hostName,
      lanUrl,
      ...(allLan.length > 1 ? { lanUrls: allLan } : {}),
      tunnelUrl: tunnelUrl || undefined,
      pairSecret: secret,
    })
    return { pairSecret: secret, expiresAt, lanUrl, tunnelUrl, qrPayload }
  }

  claimPairing(
    pairSecret: string,
    name: string,
    platform: PairedDevice['platform'],
    autoApprove = false,
  ): { device: PairedDevice; token: string } | null {
    const pending = this.pendingPairs.get(pairSecret)
    if (!pending || pending.expiresAtMs <= Date.now()) {
      this.pendingPairs.delete(pairSecret)
      return null
    }
    this.pendingPairs.delete(pairSecret)
    const now = new Date()
    const token = `agyd_${randomBytes(28).toString('base64url')}`
    const stored: StoredDevice = {
      deviceId: randomUUID(),
      name: name.trim().slice(0, 64) || 'Android 设备',
      platform,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + DEVICE_TTL_MS).toISOString(),
      lastSeenAt: now.toISOString(),
      approved: autoApprove,
      tokenHash: sha256Hex(token),
    }
    this.store.devices.push(stored)
    this.save()
    const { tokenHash: _h, token: _t, ...pub } = stored
    return { device: pub, token }
  }

  approveDevice(deviceId: string): boolean {
    const dev = this.store.devices.find((d) => d.deviceId === deviceId)
    if (!dev) return false
    dev.approved = true
    this.save()
    return true
  }

  checkDeviceApproval(token: string | undefined): { found: boolean; approved: boolean; deviceId?: string } {
    if (!token) return { found: false, approved: false }
    if (safeEqual(token, this.store.lanToken)) return { found: true, approved: true }
    const hash = sha256Hex(token)
    const now = Date.now()
    for (const dev of this.store.devices) {
      if (Date.parse(dev.expiresAt) > now && safeEqual(hash, dev.tokenHash)) {
        return { found: true, approved: dev.approved, deviceId: dev.deviceId }
      }
    }
    return { found: false, approved: false }
  }

  issueWsTicket(deviceId?: string): { ticket: string; expiresAt: string } {
    const now = Date.now()
    for (const [k, entry] of this.wsTickets) {
      if (entry.expiresAtMs <= now) this.wsTickets.delete(k)
    }
    const ticket = `wst_${randomBytes(20).toString('base64url')}`
    const expiresAtMs = now + WS_TICKET_TTL_MS
    this.wsTickets.set(ticket, { expiresAtMs, deviceId })
    return { ticket, expiresAt: new Date(expiresAtMs).toISOString() }
  }

  consumeWsTicket(ticket: string | undefined): { ok: boolean; deviceId?: string } {
    if (!ticket) return { ok: false }
    const entry = this.wsTickets.get(ticket)
    this.wsTickets.delete(ticket)
    if (!entry || entry.expiresAtMs <= Date.now()) return { ok: false }
    return { ok: true, deviceId: entry.deviceId }
  }

  verifyToken(token: string | undefined): { ok: boolean; deviceId?: string; isLan?: boolean } {
    if (!token) return { ok: false }
    if (safeEqual(token, this.store.lanToken)) return { ok: true, isLan: true }
    const hash = sha256Hex(token)
    const now = Date.now()
    for (const dev of this.store.devices) {
      if (dev.approved && Date.parse(dev.expiresAt) > now && safeEqual(hash, dev.tokenHash)) {
        dev.lastSeenAt = new Date(now).toISOString()
        return { ok: true, deviceId: dev.deviceId }
      }
    }
    return { ok: false }
  }

  extractToken(req: IncomingMessage): string | undefined {
    const auth = req.headers.authorization
    if (typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.slice(7).trim()
    return undefined
  }

  authorizeRequest(req: IncomingMessage): { ok: boolean; deviceId?: string; isLoopback?: boolean } {
    if (this.isDirectLoopback(req)) return { ok: true, isLoopback: true }
    const v = this.verifyToken(this.extractToken(req))
    return v.ok ? { ok: true, deviceId: v.deviceId } : { ok: false }
  }

  isAuthorized(req: IncomingMessage): boolean {
    return this.authorizeRequest(req).ok
  }

  authorizeWs(req: IncomingMessage, url: URL): { ok: boolean; deviceId?: string } {
    if (this.isDirectLoopback(req)) return { ok: true }
    const v = this.verifyToken(this.extractToken(req))
    if (v.ok) return { ok: true, deviceId: v.deviceId }
    const ticket = url.searchParams.get('ticket') || undefined
    return this.consumeWsTicket(ticket)
  }

  isWsAuthorized(req: IncomingMessage, url: URL): boolean {
    return this.authorizeWs(req, url).ok
  }

  listDevices(): PairedDevice[] {
    return this.store.devices.map(({ tokenHash: _h, token: _t, ...rest }) => rest)
  }

  revokeDevice(deviceId: string): boolean {
    const prev = this.store.devices.length
    this.store.devices = this.store.devices.filter((d) => d.deviceId !== deviceId)
    if (this.store.devices.length !== prev) {
      this.save()
      return true
    }
    return false
  }
}
