import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import type { PairedDevice, PairingOffer } from '@agy-go/protocol'
import { DATA_DIR, readJsonFile, writeJsonAtomic } from './config.js'

interface StoredDevice extends PairedDevice {
  token: string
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

const AUTH_FILE = join(DATA_DIR, 'auth.json')
const PAIR_TTL_MS = 5 * 60_000
const DEVICE_TTL_MS = 30 * 24 * 60 * 60_000

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

export class AuthManager {
  private store: AuthStore
  private pendingPairs = new Map<string, PendingPair>()

  constructor() {
    const loaded = readJsonFile<Partial<AuthStore>>(AUTH_FILE, {})
    this.store = {
      lanToken: typeof loaded.lanToken === 'string' && loaded.lanToken.length >= 16
        ? loaded.lanToken
        : randomBytes(24).toString('base64url'),
      devices: Array.isArray(loaded.devices) ? loaded.devices : [],
    }
    this.save()
  }

  private save(): void {
    writeJsonAtomic(AUTH_FILE, this.store)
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
    const addr = req.socket.remoteAddress || ''
    const loopback = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
    if (!loopback) return false
    const proxyHeaders = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'cf-connecting-ip', 'x-real-ip']
    return !proxyHeaders.some((h) => Boolean(req.headers[h]))
  }

  createPairingOffer(lanUrl: string, tunnelUrl: string | null | undefined, hostName: string): PairingOffer {
    const now = Date.now()
    for (const [k, v] of this.pendingPairs) {
      if (v.expiresAtMs <= now) this.pendingPairs.delete(k)
    }
    const secret = randomBytes(18).toString('base64url')
    const expiresAtMs = now + PAIR_TTL_MS
    const expiresAt = new Date(expiresAtMs).toISOString()
    this.pendingPairs.set(secret, { secret, expiresAtMs, expiresAt })
    const qrPayload = JSON.stringify({
      type: 'agy-go-pair',
      hostName,
      lanUrl,
      tunnelUrl: tunnelUrl || undefined,
      pairSecret: secret,
    })
    return { pairSecret: secret, expiresAt, lanUrl, tunnelUrl, qrPayload }
  }

  claimPairing(
    pairSecret: string,
    name: string,
    platform: PairedDevice['platform'],
    autoApprove = true,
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
      token,
    }
    this.store.devices.push(stored)
    this.save()
    const { token: _t, ...pub } = stored
    return { device: pub, token }
  }

  verifyToken(token: string | undefined): { ok: boolean; deviceId?: string; isLan?: boolean } {
    if (!token) return { ok: false }
    if (safeEqual(token, this.store.lanToken)) return { ok: true, isLan: true }
    const now = Date.now()
    for (const dev of this.store.devices) {
      if (dev.approved && Date.parse(dev.expiresAt) > now && safeEqual(token, dev.token)) {
        dev.lastSeenAt = new Date(now).toISOString()
        return { ok: true, deviceId: dev.deviceId }
      }
    }
    return { ok: false }
  }

  extractToken(req: IncomingMessage, url: URL): string | undefined {
    const auth = req.headers.authorization
    if (typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.slice(7).trim()
    return url.searchParams.get('token') || undefined
  }

  isAuthorized(req: IncomingMessage, url: URL): boolean {
    if (this.isDirectLoopback(req)) return true
    return this.verifyToken(this.extractToken(req, url)).ok
  }

  listDevices(): PairedDevice[] {
    return this.store.devices.map(({ token: _t, ...rest }) => rest)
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
