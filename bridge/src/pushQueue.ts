import { randomUUID } from 'node:crypto'
import type { PushNotificationItem } from '@agy-go/protocol'

interface Waiter {
  resolve: (items: PushNotificationItem[]) => void
  timer: ReturnType<typeof setTimeout>
}

interface DeviceQueue {
  token: string
  deviceId?: string
  items: Array<PushNotificationItem & { expiresAtMs: number }>
  waiters: Set<Waiter>
  lastPollAt: number
}

const MAX_PENDING_PER_DEVICE = 32
const MAX_QUEUES = 64
const ITEM_TTL_MS = 10 * 60_000
const STALE_QUEUE_MS = 7 * 24 * 60 * 60_000
const LONG_POLL_MS = 25_000

export class PushQueueManager {
  private queues = new Map<string, DeviceQueue>()

  register(pullToken: string, deviceId?: string): void {
    if (!pullToken || pullToken.length < 16) return
    const now = Date.now()
    for (const [tok, q] of this.queues) {
      if (now - q.lastPollAt > STALE_QUEUE_MS && q.waiters.size === 0) {
        this.queues.delete(tok)
      }
    }
    const existing = this.queues.get(pullToken)
    if (existing) {
      existing.lastPollAt = now
      if (deviceId) existing.deviceId = deviceId
      return
    }
    if (this.queues.size >= MAX_QUEUES) {
      const oldest = [...this.queues.entries()].sort((a, b) => a[1].lastPollAt - b[1].lastPollAt)[0]
      if (oldest) this.unregister(oldest[0])
    }
    this.queues.set(pullToken, {
      token: pullToken,
      deviceId,
      items: [],
      waiters: new Set(),
      lastPollAt: now,
    })
  }

  unregister(pullToken: string): void {
    const q = this.queues.get(pullToken)
    if (!q) return
    for (const w of q.waiters) {
      clearTimeout(w.timer)
      w.resolve([])
    }
    this.queues.delete(pullToken)
  }

  unregisterByDevice(deviceId: string): void {
    for (const [token, q] of this.queues) {
      if (q.deviceId === deviceId) this.unregister(token)
    }
  }

  broadcast(item: Omit<PushNotificationItem, 'id' | 'createdAt'>): void {
    const now = Date.now()
    const full: PushNotificationItem & { expiresAtMs: number } = {
      ...item,
      id: randomUUID(),
      createdAt: new Date(now).toISOString(),
      expiresAtMs: now + ITEM_TTL_MS,
    }
    for (const q of this.queues.values()) {
      q.items = q.items.filter((i) => i.expiresAtMs > now)
      q.items.push(full)
      if (q.items.length > MAX_PENDING_PER_DEVICE) {
        q.items = q.items.slice(q.items.length - MAX_PENDING_PER_DEVICE)
      }
      if (q.waiters.size > 0) {
        const snapshot = q.items.map(({ expiresAtMs: _e, ...pub }) => pub)
        for (const w of q.waiters) {
          clearTimeout(w.timer)
          w.resolve(snapshot)
        }
        q.waiters.clear()
      }
    }
  }

  pull(pullToken: string, ackIds?: string[]): Promise<PushNotificationItem[] | null> {
    const q = this.queues.get(pullToken)
    if (!q) return Promise.resolve(null)
    const now = Date.now()
    q.lastPollAt = now
    if (ackIds && ackIds.length > 0) {
      const ackSet = new Set(ackIds)
      q.items = q.items.filter((i) => !ackSet.has(i.id))
    }
    q.items = q.items.filter((i) => i.expiresAtMs > now)
    if (q.items.length > 0) {
      return Promise.resolve(q.items.map(({ expiresAtMs: _e, ...pub }) => pub))
    }
    return new Promise((resolve) => {
      const waiter: Waiter = {
        resolve,
        timer: setTimeout(() => {
          q.waiters.delete(waiter)
          resolve([])
        }, LONG_POLL_MS),
      }
      q.waiters.add(waiter)
    })
  }
}
