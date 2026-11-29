import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { EventEnvelope, ProjectSummary, SessionSummary } from '@agy-go/protocol'
import { DATA_DIR, SESSIONS_DIR, ensureDataDirs, readJsonFile, writeJsonAtomic } from './config.js'

const INDEX_FILE = join(DATA_DIR, 'sessions.json')

export class SessionStore {
  private sessions = new Map<string, SessionSummary>()

  constructor() {
    ensureDataDirs()
    const list = readJsonFile<SessionSummary[]>(INDEX_FILE, [])
    for (const s of list) {
      this.sessions.set(s.id, {
        ...s,
        status: s.status === 'running' || s.status === 'requires-action' ? 'idle' : s.status,
        pendingDecision: undefined,
      })
    }
  }

  private saveIndex(): void {
    const arr = [...this.sessions.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    writeJsonAtomic(INDEX_FILE, arr)
  }

  get(id: string): SessionSummary | undefined {
    return this.sessions.get(id)
  }

  upsert(summary: SessionSummary): void {
    this.sessions.set(summary.id, summary)
    this.saveIndex()
  }

  delete(id: string): boolean {
    if (!this.sessions.delete(id)) return false
    this.saveIndex()
    try { rmSync(this.logPath(id), { force: true }) } catch { /* ignore */ }
    return true
  }

  list(cwdFilter?: string): SessionSummary[] {
    let arr = [...this.sessions.values()]
    if (cwdFilter) arr = arr.filter((s) => s.cwd.toLowerCase() === cwdFilter.toLowerCase())
    return arr.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  listProjects(): ProjectSummary[] {
    const map = new Map<string, ProjectSummary>()
    for (const s of this.sessions.values()) {
      const key = s.cwd.toLowerCase()
      const prev = map.get(key)
      if (!prev) {
        map.set(key, {
          path: s.cwd,
          name: s.projectName || basename(s.cwd) || s.cwd,
          sessionCount: 1,
          updatedAt: s.updatedAt,
        })
      } else {
        prev.sessionCount += 1
        if (s.updatedAt > prev.updatedAt) prev.updatedAt = s.updatedAt
      }
    }
    return [...map.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  logPath(id: string): string {
    return join(SESSIONS_DIR, `${id}.jsonl`)
  }

  appendEvent(id: string, env: EventEnvelope): void {
    ensureDataDirs()
    appendFileSync(this.logPath(id), `${JSON.stringify(env)}\n`, 'utf8')
  }

  readEvents(id: string, afterSeq = 0): EventEnvelope[] {
    const p = this.logPath(id)
    if (!existsSync(p)) return []
    const out: EventEnvelope[] = []
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      const t = line.trim()
      if (!t) continue
      try {
        const env = JSON.parse(t) as EventEnvelope
        if (env.seq > afterSeq) out.push(env)
      } catch { /* skip corrupt tail */ }
    }
    return out.sort((a, b) => a.seq - b.seq)
  }
}
