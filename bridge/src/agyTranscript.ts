import { existsSync, statSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { OfficialConversationSummary, OfficialTranscriptItem } from '@agy-go/protocol'
import { isSensitivePath } from './workspaceApi.js'

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const MAX_READ_BYTES = 4 * 1024 * 1024

export function getOfficialBrainDirs(): Array<{ source: 'antigravity-2.0' | 'agy-cli'; dir: string }> {
  const home = homedir()
  return [
    { source: 'antigravity-2.0', dir: join(home, '.gemini', 'antigravity', 'brain') },
    { source: 'agy-cli', dir: join(home, '.gemini', 'antigravity-cli', 'brain') },
  ]
}

function cleanUserRequestText(raw: string): string {
  const m = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/)
  return (m?.[1] ?? raw).trim()
}

function decodeArgs(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') {
      try { out[k] = JSON.parse(v) } catch { out[k] = v }
    } else {
      out[k] = v
    }
  }
  return out
}

function inferCwdHint(toolCalls: Array<{ name: string; args: Record<string, unknown> }>): string | undefined {
  for (const call of toolCalls) {
    const args = call.args
    for (const key of ['Cwd', 'cwd', 'SearchPath', 'DirectoryPath', 'Path', 'TargetFile', 'AbsolutePath']) {
      const val = args[key]
      if (typeof val !== 'string') continue
      const p = val.trim()
      if (!p || (!/^[A-Za-z]:[\\/]/.test(p) && !p.startsWith('/'))) continue
      try {
        if (!existsSync(p)) continue
        const st = statSync(p)
        const dir = st.isDirectory() ? p : dirname(p)
        if (!isSensitivePath(dir)) return dir
      } catch { /* ignore inaccessible path */ }
    }
  }
  return undefined
}

export function parseTranscriptLines(text: string): {
  items: OfficialTranscriptItem[]
  title: string
  model?: string
  status: OfficialConversationSummary['status']
  lastPreview?: string
  cwdHint?: string
} {
  const items: OfficialTranscriptItem[] = []
  let title = ''
  let model: string | undefined
  let lastStepStatus = ''
  let lastStepType = ''
  let lastHasTools = false
  let lastPreview: string | undefined
  let cwdHint: string | undefined

  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let step: Record<string, unknown>
    try { step = JSON.parse(trimmed) as Record<string, unknown> } catch { continue }

    const stepIndex = typeof step.step_index === 'number' ? step.step_index : items.length
    const type = typeof step.type === 'string' ? step.type.toUpperCase() : ''
    const status = typeof step.status === 'string' ? step.status.toUpperCase() : ''
    const createdAt = typeof step.created_at === 'string' ? step.created_at : undefined
    const rawContent = typeof step.content === 'string' ? step.content : ''
    const thinking = typeof step.thinking === 'string' ? step.thinking : typeof step.thought === 'string' ? step.thought : undefined
    if (typeof step.model === 'string' && step.model) model = step.model

    lastStepStatus = status
    lastStepType = type
    const rawCalls = Array.isArray(step.tool_calls) ? step.tool_calls : []
    lastHasTools = rawCalls.length > 0

    if (type === 'USER_INPUT') {
      const cleaned = cleanUserRequestText(rawContent)
      if (!title && cleaned) title = cleaned.split('\n')[0]!.slice(0, 60)
      if (cleaned) {
        items.push({ stepIndex, role: 'user', createdAt, content: cleaned })
        lastPreview = cleaned.slice(0, 120)
      }
    } else if (type === 'PLANNER_RESPONSE') {
      const toolCalls = rawCalls
        .map((c) => {
          if (!c || typeof c !== 'object') return null
          const o = c as Record<string, unknown>
          const name = typeof o.name === 'string' ? o.name : 'tool'
          return { name, args: decodeArgs(o.args ?? o.arguments) }
        })
        .filter((x): x is { name: string; args: Record<string, unknown> } => x !== null)
      if (!cwdHint && toolCalls.length > 0) cwdHint = inferCwdHint(toolCalls)
      if (rawContent.trim() || thinking?.trim() || toolCalls.length > 0) {
        items.push({
          stepIndex,
          role: 'assistant',
          createdAt,
          content: rawContent.trim(),
          ...(thinking?.trim() ? { thinking: thinking.trim() } : {}),
          ...(model ? { model } : {}),
          ...(toolCalls.length > 0 ? { toolCalls } : {}),
        })
        if (rawContent.trim()) lastPreview = rawContent.trim().slice(0, 120)
      }
    } else if (type === 'GENERIC' && rawContent.trim()) {
      const isError = status === 'ERROR' || status === 'FAILED'
      items.push({ stepIndex, role: 'tool', createdAt, content: rawContent.slice(0, 1200), isError })
    }
  }

  let derivedStatus: OfficialConversationSummary['status'] = 'idle'
  if (lastStepStatus === 'RUNNING' || lastStepStatus === 'PENDING' || lastStepStatus === 'IN_PROGRESS') {
    derivedStatus = 'running'
  } else if (lastStepStatus === 'ERROR' || lastStepStatus === 'FAILED') {
    derivedStatus = 'failed'
  } else if (lastStepStatus === 'DONE' || lastStepStatus === 'COMPLETED') {
    derivedStatus = lastStepType === 'PLANNER_RESPONSE' && lastHasTools ? 'running' : 'completed'
  }
  return { items, title: title || '反重力对话', model, status: derivedStatus, lastPreview, cwdHint }
}

function transcriptFileFor(baseDir: string, id: string): string {
  return join(baseDir, id, '.system_generated', 'logs', 'transcript.jsonl')
}

async function readBoundedTail(filePath: string): Promise<string> {
  const info = await stat(filePath)
  const buf = await readFile(filePath)
  if (info.size <= MAX_READ_BYTES) return buf.toString('utf8')
  const slice = buf.subarray(buf.length - MAX_READ_BYTES).toString('utf8')
  const nl = slice.indexOf('\n')
  return nl >= 0 ? slice.slice(nl + 1) : slice
}

export async function listOfficialBrains(limit = 40): Promise<OfficialConversationSummary[]> {
  const candidates: Array<{
    id: string
    source: 'antigravity-2.0' | 'agy-cli'
    filePath: string
    mtimeMs: number
  }> = []

  for (const { source, dir } of getOfficialBrainDirs()) {
    if (!existsSync(dir)) continue
    let entries: string[]
    try { entries = await readdir(dir) } catch { continue }
    for (const id of entries) {
      if (!SAFE_ID_RE.test(id)) continue
      const filePath = transcriptFileFor(dir, id)
      try {
        const st = await stat(filePath)
        if (st.isFile() && st.size > 0) {
          candidates.push({ id, source, filePath, mtimeMs: st.mtimeMs })
        }
      } catch { /* no transcript */ }
    }
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
  const top = candidates.slice(0, limit)
  const results = await Promise.all(
    top.map(async (c): Promise<OfficialConversationSummary | null> => {
      try {
        const text = await readBoundedTail(c.filePath)
        const parsed = parseTranscriptLines(text)
        return {
          id: c.id,
          source: c.source,
          title: parsed.title,
          updatedAt: new Date(c.mtimeMs).toISOString(),
          stepCount: parsed.items.length,
          model: parsed.model,
          status: parsed.status,
          lastPreview: parsed.lastPreview,
          cwdHint: parsed.cwdHint,
        }
      } catch {
        return null
      }
    }),
  )
  return results.filter((x): x is OfficialConversationSummary => x !== null)
}

export async function readOfficialBrainTranscript(
  id: string,
  source: 'antigravity-2.0' | 'agy-cli',
): Promise<{ summary: OfficialConversationSummary; items: OfficialTranscriptItem[] } | null> {
  if (!SAFE_ID_RE.test(id)) return null
  const entry = getOfficialBrainDirs().find((d) => d.source === source)
  if (!entry) return null
  const filePath = transcriptFileFor(entry.dir, id)
  try {
    const st = await stat(filePath)
    const text = await readBoundedTail(filePath)
    const parsed = parseTranscriptLines(text)
    return {
      summary: {
        id,
        source,
        title: parsed.title,
        updatedAt: new Date(st.mtimeMs).toISOString(),
        stepCount: parsed.items.length,
        model: parsed.model,
        status: parsed.status,
        lastPreview: parsed.lastPreview,
        cwdHint: parsed.cwdHint,
      },
      items: parsed.items,
    }
  } catch {
    return null
  }
}
