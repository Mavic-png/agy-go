import type { OfficialConversationSummary, OfficialTranscriptItem } from '@agy-go/protocol'
import { listOfficialBrains, readOfficialBrainTranscript } from './agyTranscript.js'

export class Agy20Mirror {
  isConversationServiceAvailable(): boolean {
    return Boolean(process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN)
  }

  private async callConversationService<T>(method: string, body: Record<string, unknown>): Promise<T | null> {
    const addr = process.env.ANTIGRAVITY_LS_ADDRESS
    const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN
    if (!addr || !csrf) return null
    try {
      const res = await fetch(`http://${addr}/product.v1.ConversationService/${method}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': csrf,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      })
      if (!res.ok) return null
      return (await res.json()) as T
    } catch {
      return null
    }
  }

  async listConversations(limit = 40): Promise<OfficialConversationSummary[]> {
    const diskList = await listOfficialBrains(limit)
    const apiData = await this.callConversationService<{
      conversations?: Array<{
        id?: string
        annotations?: { title?: string }
        state?: { summary?: string; runState?: string; updateTime?: string }
      }>
    }>('ListConversations', { pageSize: limit, includeArchived: false })

    if (!apiData?.conversations) return diskList
    const metaById = new Map(apiData.conversations.filter((c) => c.id).map((c) => [c.id!, c]))
    return diskList.map((item) => {
      const meta = metaById.get(item.id)
      if (!meta) return item
      const apiTitle = meta.annotations?.title || meta.state?.summary
      const runState = meta.state?.runState
      const status =
        runState === 'RUN_STATE_RUNNING' ? 'running' : runState === 'RUN_STATE_IDLE' ? 'idle' : item.status
      return {
        ...item,
        title: apiTitle || item.title,
        status,
        updatedAt: meta.state?.updateTime || item.updatedAt,
      }
    })
  }

  async getTranscript(
    id: string,
    source: 'antigravity-2.0' | 'agy-cli',
  ): Promise<{ summary: OfficialConversationSummary; items: OfficialTranscriptItem[] } | null> {
    return readOfficialBrainTranscript(id, source)
  }

  async createDesktopConversation(prompt: string, title?: string): Promise<{ id?: string; ok: boolean; error?: string }> {
    if (!this.isConversationServiceAvailable()) {
      return { ok: false, error: '当前未检测到 Antigravity 2.0 本地服务环境变量（需以 Sidecar 方式随反重力运行）' }
    }
    const res = await this.callConversationService<{ conversation?: { id?: string } }>('CreateConversation', {
      ...(title ? { title } : {}),
      prompt: [{ text: prompt }],
    })
    if (!res?.conversation?.id) return { ok: false, error: '调用 Antigravity ConversationService 失败' }
    return { ok: true, id: res.conversation.id }
  }

  async buildHandoffPrompt(id: string, source: 'antigravity-2.0' | 'agy-cli'): Promise<string | null> {
    const data = await this.getTranscript(id, source)
    if (!data) return null
    const recent = data.items
      .filter((i) => i.role === 'user' || (i.role === 'assistant' && i.content))
      .slice(-10)
      .map((i) => `${i.role === 'user' ? '用户' : '助手'}：${i.content.slice(0, 600)}`)
      .join('\n\n')
    return `[从官方反重力对话「${data.summary.title}」(${id}) 接力同步]\n以下是最近对话摘要，请记住上下文并继续配合我：\n\n${recent}`
  }
}
