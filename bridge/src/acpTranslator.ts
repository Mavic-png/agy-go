import type {
  ElicitationOption,
  ElicitationQuestion,
  PermissionOption,
  PermissionRequest,
  PlanStep,
  QuestionRequest,
  UsageDelta,
} from '@agy-go/protocol'
import { asObj, type RpcObject } from './agyAcp.js'

export function extractTextContent(content: unknown): string {
  if (typeof content === 'string') return content
  const o = asObj(content)
  if (typeof o?.text === 'string') return o.text
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        const b = asObj(item)
        return typeof b?.text === 'string' ? b.text : ''
      })
      .join('')
  }
  return ''
}

export function parsePermissionRequest(rpcId: string, params: RpcObject): PermissionRequest {
  const tool = asObj(params.toolCall) ?? {}
  const toolName = String(tool.name || tool.title || 'tool')
  const rawInput = asObj(tool.rawInput) ?? {}
  const cmd = typeof rawInput.CommandLine === 'string'
    ? rawInput.CommandLine
    : typeof rawInput.command === 'string'
      ? rawInput.command
      : undefined
  const filePath = typeof rawInput.Path === 'string'
    ? rawInput.Path
    : typeof rawInput.file_path === 'string'
      ? rawInput.file_path
      : undefined

  const rawOptions = Array.isArray(params.options) ? params.options : []
  const options: PermissionOption[] = rawOptions.flatMap((opt) => {
    const o = asObj(opt)
    if (typeof o?.optionId !== 'string') return []
    const k = String(o.kind || '').toLowerCase()
    const kind: PermissionOption['kind'] = k.includes('reject') || k.includes('deny')
      ? 'reject'
      : k.includes('always')
        ? 'allow-always'
        : 'allow-once'
    return [{ optionId: o.optionId, label: String(o.name || o.optionId), kind }]
  })

  return {
    requestId: rpcId,
    toolCallId: typeof tool.toolCallId === 'string' ? tool.toolCallId : undefined,
    toolName,
    title: String(tool.title || `允许执行 ${toolName}？`),
    command: cmd,
    filePath,
    defaultToNo: Boolean(cmd),
    options,
  }
}

export function parseElicitationRequest(rpcId: string, params: RpcObject): QuestionRequest | null {
  const schema = asObj(params.requestedSchema)
  const props = asObj(schema?.properties)
  if (!props) return null
  const byIdx = new Map<number, { sel?: RpcObject; other?: RpcObject }>()
  for (const [k, v] of Object.entries(props)) {
    const o = asObj(v)
    if (!o) continue
    const sm = k.match(/^q([1-9]\d*)$/)
    if (sm) {
      const i = Number(sm[1])
      byIdx.set(i, { ...byIdx.get(i), sel: o })
      continue
    }
    const om = k.match(/^q([1-9]\d*)_other$/)
    if (om) {
      const i = Number(om[1])
      byIdx.set(i, { ...byIdx.get(i), other: o })
    }
  }
  const questions: ElicitationQuestion[] = []
  for (const idx of [...byIdx.keys()].sort((a, b) => a - b)) {
    const pair = byIdx.get(idx)!
    const sel = pair.sel
    const multiSelect = sel?.type === 'array'
    const rawChoices = multiSelect ? asObj(sel?.items)?.anyOf : sel?.oneOf
    const options: ElicitationOption[] = Array.isArray(rawChoices)
      ? rawChoices.flatMap((c) => {
          const co = asObj(c)
          return typeof co?.const === 'string'
            ? [{ value: co.const, label: String(co.title || co.const) }]
            : []
        })
      : []
    const qText = String(sel?.description || sel?.title || pair.other?.description || `问题 ${idx}`)
    questions.push({ index: idx, question: qText, multiSelect, options, allowFreeText: Boolean(pair.other) })
  }
  if (questions.length === 0) return null
  return {
    requestId: rpcId,
    toolCallId: typeof params.toolCallId === 'string' ? params.toolCallId : undefined,
    title: typeof params.message === 'string' ? params.message : undefined,
    questions,
  }
}

export function buildElicitationReply(
  req: QuestionRequest,
  answers: Record<string, string | string[]> | undefined,
  cancelled?: boolean,
): RpcObject {
  if (cancelled || !answers) return { action: 'cancel' }
  const content: RpcObject = {}
  for (const q of req.questions) {
    const key = `q${q.index}`
    const raw = answers[key] ?? answers[String(q.index)]
    if (raw === undefined) continue
    if (q.multiSelect) {
      const list = Array.isArray(raw) ? raw : [raw]
      const known = new Set(q.options.map((o) => o.value))
      const selected = list.filter((v) => known.has(v))
      const others = list.filter((v) => !known.has(v))
      if (selected.length > 0) content[key] = selected
      if (others.length > 0 && q.allowFreeText) content[`${key}_other`] = others.join(', ')
    } else {
      const val = Array.isArray(raw) ? raw[0] || '' : raw
      const known = q.options.some((o) => o.value === val)
      if (known) content[key] = val
      else if (q.allowFreeText && val) content[`${key}_other`] = val
      else if (val) content[key] = val
    }
  }
  return { action: 'accept', content }
}

export function parsePlanSteps(raw: unknown): PlanStep[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item) => {
    const o = asObj(item)
    const content = typeof o?.content === 'string'
      ? o.content
      : typeof o?.title === 'string'
        ? o.title
        : ''
    if (!content) return []
    const st = String(o?.status || 'pending').toLowerCase()
    const status: PlanStep['status'] = st.includes('comp') || st === 'done'
      ? 'completed'
      : st.includes('prog') || st === 'running'
        ? 'in_progress'
        : 'pending'
    return [{ content, status }]
  })
}

export function parseUsageDelta(raw: unknown): UsageDelta | undefined {
  const u = asObj(raw)
  if (!u) return undefined
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  const inputTokens = num(u.inputTokens)
  const rawOut = num(u.outputTokens)
  const thought = num(u.thoughtTokens)
  const cacheReadTokens = num(u.cachedReadTokens ?? u.cacheReadTokens)
  const cacheCreationTokens = num(u.cachedWriteTokens ?? u.cacheCreationTokens)
  const total = typeof u.totalTokens === 'number' && Number.isFinite(u.totalTokens) ? u.totalTokens : undefined
  const promptSum = inputTokens + cacheReadTokens + cacheCreationTokens
  const inclusive =
    thought > 0 &&
    rawOut >= thought &&
    total !== undefined &&
    Math.abs(total - (promptSum + rawOut)) < Math.abs(total - (promptSum + rawOut + thought))
  return {
    inputTokens,
    outputTokens: inclusive ? rawOut : rawOut + thought,
    cacheReadTokens,
    cacheCreationTokens,
  }
}
