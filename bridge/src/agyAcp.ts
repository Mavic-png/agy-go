import { type ChildProcess } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgyHealthStatus, ModelInfo, PermissionMode, SlashCommandInfo } from '@agy-go/protocol'
import { buildCleanAgyEnv, findAgyBinary, killProcessTree, readAgyVersion, safeRemoveDir, spawnCrossPlatform } from './agyBinary.js'

export type RpcObject = Record<string, unknown>
export type RpcId = string | number

export function asObj(v: unknown): RpcObject | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as RpcObject) : undefined
}

export function toAcpMode(mode: PermissionMode): string | undefined {
  if (mode === 'acceptEdits') return 'accept-edits'
  if (mode === 'default' || mode === 'auto' || mode === 'plan') return mode
  return undefined
}

export function fromAcpMode(mode: unknown): PermissionMode | undefined {
  if (mode === 'accept-edits') return 'acceptEdits'
  if (mode === 'default' || mode === 'auto' || mode === 'plan') return mode
  return undefined
}

export function findConfigOption(obj: RpcObject, category: string): RpcObject | undefined {
  if (!Array.isArray(obj.configOptions)) return undefined
  return obj.configOptions
    .map(asObj)
    .find((opt) => opt?.type === 'select' && (opt.category === category || opt.id === category))
}

export function parseSelectOptions(raw: unknown): Array<{ id: string; name: string }> {
  if (!Array.isArray(raw)) return []
  const result: Array<{ id: string; name: string }> = []
  for (const item of raw) {
    const o = asObj(item)
    if (typeof o?.value === 'string' && typeof o.name === 'string') {
      result.push({ id: o.value, name: o.name })
    } else if (Array.isArray(o?.options)) {
      for (const sub of o.options) {
        const s = asObj(sub)
        if (typeof s?.value === 'string' && typeof s.name === 'string') {
          result.push({ id: s.value, name: s.name })
        }
      }
    }
  }
  return result
}

export function parseCommands(raw: unknown): SlashCommandInfo[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    const o = asObj(entry)
    const rawName = typeof o?.name === 'string' ? o.name.trim() : ''
    const name = rawName.startsWith('/') ? rawName.slice(1) : rawName
    if (!name) return []
    const desc = typeof o?.description === 'string' ? o.description : ''
    const hint = typeof asObj(o?.input)?.hint === 'string' ? (asObj(o?.input)!.hint as string) : undefined
    return [{ name, description: desc, ...(hint ? { argumentHint: hint } : {}) }]
  })
}

interface PendingRpc {
  resolve: (val: RpcObject) => void
  reject: (err: Error) => void
  timer?: ReturnType<typeof setTimeout>
}

export class AgyAcpClient {
  readonly proc: ChildProcess
  private nextId = 0
  private pending = new Map<number, PendingRpc>()
  private buffer = ''
  private stderrBuf = ''
  private stderrTail = ''
  private closed = false
  onMessage?: (method: string, params: RpcObject, id?: RpcId) => void
  onClose?: (error?: Error) => void

  sessionId = ''
  version?: string
  modelId?: string
  effort?: string
  permissionMode: PermissionMode = 'default'
  launchedWithBypass = false
  supportsImages = false
  supportsResume = false
  supportsClose = false
  modelConfigId?: string
  effortConfigId?: string
  modeConfigId?: string
  availableModels: ModelInfo[] = []
  availableEfforts: string[] = []
  availableCommands: SlashCommandInfo[] = []

  constructor(binary: string, args: string[], cwd: string) {
    this.proc = spawnCrossPlatform(binary, args, {
      cwd,
      env: buildCleanAgyEnv(cwd),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.proc.stdout?.on('data', (chunk: Buffer) => this.onData(chunk))
    this.proc.stderr?.on('data', (chunk: Buffer) => this.onStderr(chunk))
    this.proc.on('exit', (code) => {
      const detail = this.stderrTail.trim().slice(-240)
      const msg = code && detail
        ? `Antigravity CLI 进程已退出 (code=${code}): ${detail}`
        : 'Antigravity CLI 进程已退出'
      this.handleClose(new Error(msg))
    })
    this.proc.on('error', (err) => this.handleClose(err))
  }

  private onStderr(chunk: Buffer): void {
    const text = chunk.toString('utf8')
    this.stderrTail = (this.stderrTail + text).slice(-4096)
    this.stderrBuf += text
    let idx: number
    while ((idx = this.stderrBuf.indexOf('\n')) >= 0) {
      const line = this.stderrBuf.slice(0, idx).trim()
      this.stderrBuf = this.stderrBuf.slice(idx + 1)
      if (line.includes('Open the following link to authenticate')) {
        this.handleClose(new Error('LOGIN_REQUIRED'))
        return
      }
    }
    if (this.stderrBuf.includes('Open the following link to authenticate')) {
      this.handleClose(new Error('LOGIN_REQUIRED'))
    }
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString('utf8')
    let idx: number
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).trim()
      this.buffer = this.buffer.slice(idx + 1)
      if (line) this.handleLine(line)
    }
  }

  private handleLine(line: string): void {
    if (line.startsWith('Open the following link to authenticate')) {
      this.handleClose(new Error('LOGIN_REQUIRED'))
      return
    }
    let frame: RpcObject | undefined
    try { frame = asObj(JSON.parse(line)) } catch { return }
    if (frame?.jsonrpc !== '2.0') return
    const id = typeof frame.id === 'number' || typeof frame.id === 'string' ? frame.id : undefined
    if (typeof frame.method === 'string') {
      const params = asObj(frame.params) ?? {}
      if (this.onMessage) this.onMessage(frame.method, params, id)
      else if (id !== undefined) this.reply(id, undefined, -32601)
      return
    }
    if (typeof id === 'number') {
      const waiter = this.pending.get(id)
      if (!waiter) return
      this.pending.delete(id)
      if (waiter.timer) clearTimeout(waiter.timer)
      if ('error' in frame) {
        const errObj = asObj(frame.error)
        const code = errObj?.code
        const msg = typeof errObj?.message === 'string' ? errObj.message : 'ACP RPC Error'
        waiter.reject(new Error(code === -32000 ? 'LOGIN_REQUIRED' : msg))
      } else {
        waiter.resolve(asObj(frame.result) ?? {})
      }
    }
  }

  private handleClose(err?: Error): void {
    if (this.closed) return
    this.closed = true
    for (const w of this.pending.values()) {
      if (w.timer) clearTimeout(w.timer)
      w.reject(err || new Error('ACP 连接已关闭'))
    }
    this.pending.clear()
    this.onClose?.(err)
  }

  get isOpen(): boolean {
    return !this.closed && this.proc.exitCode === null
  }

  private writeFrame(frame: RpcObject): boolean {
    if (!this.isOpen || !this.proc.stdin) return false
    try {
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)
      return true
    } catch {
      this.handleClose(new Error('写入 ACP stdin 失败'))
      return false
    }
  }

  request(method: string, params: RpcObject, timeoutMs = 20_000): Promise<RpcObject> {
    if (!this.isOpen) return Promise.reject(new Error('ACP 连接已关闭'))
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            this.pending.delete(id)
            reject(new Error(`ACP 请求超时: ${method}`))
          }, timeoutMs)
        : undefined
      this.pending.set(id, { resolve, reject, timer })
      if (!this.writeFrame({ id, method, params })) {
        this.pending.delete(id)
        if (timer) clearTimeout(timer)
        reject(new Error('发送 ACP 请求失败'))
      }
    })
  }

  notify(method: string, params: RpcObject): boolean {
    return this.writeFrame({ method, params })
  }

  reply(id: RpcId, result?: RpcObject, errorCode?: number): boolean {
    return this.writeFrame({
      id,
      ...(errorCode
        ? { error: { code: errorCode, message: errorCode === -32602 ? 'Invalid params' : 'Unsupported' } }
        : { result: result ?? {} }),
    })
  }

  syncConfigOptions(obj: RpcObject): void {
    const model = findConfigOption(obj, 'model')
    if (typeof model?.id === 'string') this.modelConfigId = model.id
    if (typeof model?.currentValue === 'string') this.modelId = model.currentValue
    const models = parseSelectOptions(model?.options)
    if (models.length > 0) this.availableModels = models

    const effort = findConfigOption(obj, 'thought_level')
    if (effort) {
      if (typeof effort.id === 'string') this.effortConfigId = effort.id
      if (typeof effort.currentValue === 'string') this.effort = effort.currentValue
      this.availableEfforts = parseSelectOptions(effort.options).map((o) => o.id)
    }

    const mode = findConfigOption(obj, 'mode')
    if (typeof mode?.id === 'string') this.modeConfigId = mode.id
    const mapped = fromAcpMode(mode?.currentValue)
    if (!this.launchedWithBypass && mapped) this.permissionMode = mapped
  }

  async setConfig(opts: { model?: string; effort?: string; permissionMode?: PermissionMode }): Promise<void> {
    if (opts.model && this.modelConfigId && opts.model !== this.modelId) {
      const res = await this.request('session/set_config_option', {
        sessionId: this.sessionId,
        configId: this.modelConfigId,
        value: opts.model,
      })
      this.syncConfigOptions(res)
    }
    if (opts.effort && this.effortConfigId && opts.effort !== this.effort) {
      const res = await this.request('session/set_config_option', {
        sessionId: this.sessionId,
        configId: this.effortConfigId,
        value: opts.effort,
      })
      this.syncConfigOptions(res)
    }
    if (opts.permissionMode && this.modeConfigId && !this.launchedWithBypass) {
      const acpMode = toAcpMode(opts.permissionMode)
      if (acpMode) {
        const res = await this.request('session/set_config_option', {
          sessionId: this.sessionId,
          configId: this.modeConfigId,
          value: acpMode,
        })
        this.syncConfigOptions(res)
      }
    }
  }

  prompt(blocks: unknown[]): Promise<RpcObject> {
    return this.request('session/prompt', { sessionId: this.sessionId, prompt: blocks }, 0)
  }

  cancel(): void {
    this.notify('session/cancel', { sessionId: this.sessionId })
  }

  async close(): Promise<void> {
    if (this.supportsClose && this.isOpen) {
      await this.request('session/close', { sessionId: this.sessionId }, 1500).catch(() => {})
    }
    this.handleClose()
    await killProcessTree(this.proc)
  }
}

export interface OpenAcpOptions {
  cwd: string
  nativeSessionId?: string
  model?: string
  effort?: string
  permissionMode?: PermissionMode
}

export function isBypassPermissionsAllowed(): boolean {
  return process.env.AGY_GO_ALLOW_BYPASS === '1'
}

export async function openAgyAcp(opts: OpenAcpOptions): Promise<AgyAcpClient> {
  const binary = findAgyBinary()
  if (!binary) throw new Error('未找到 agy CLI，请先安装 Antigravity CLI。')
  if (opts.permissionMode === 'bypassPermissions' && !isBypassPermissionsAllowed()) {
    throw new Error('默认禁止跳过审批（bypassPermissions），如需开启请在电脑端设置 AGY_GO_ALLOW_BYPASS=1')
  }
  const bypass = opts.permissionMode === 'bypassPermissions' && isBypassPermissionsAllowed()
  const args = ['acp', '--process-per-session', ...(bypass ? ['--dangerously-skip-permissions'] : [])]
  const client = new AgyAcpClient(binary, args, opts.cwd)
  client.launchedWithBypass = bypass
  if (bypass) client.permissionMode = 'bypassPermissions'

  client.onMessage = (method, params, id) => {
    if (id !== undefined) {
      client.reply(id, undefined, -32601)
      return
    }
    if (method === 'session/update') {
      const u = asObj(params.update)
      if (u?.sessionUpdate === 'available_commands_update') {
        client.availableCommands = parseCommands(u.availableCommands)
      }
    }
  }

  try {
    const init = await client.request('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'agy-go', version: '0.1.0' },
      clientCapabilities: { elicitation: { form: {} } },
    })
    const caps = asObj(init.agentCapabilities)
    const sessionCaps = asObj(caps?.sessionCapabilities ?? caps?.session_capabilities)
    client.version = typeof asObj(init.agentInfo)?.version === 'string'
      ? (asObj(init.agentInfo)!.version as string)
      : undefined
    client.supportsImages = asObj(caps?.promptCapabilities)?.image === true
    client.supportsResume = Boolean(sessionCaps?.resume)
    client.supportsClose = Boolean(sessionCaps?.close)

    const sessionRes = opts.nativeSessionId && client.supportsResume
      ? await client.request('session/resume', { sessionId: opts.nativeSessionId, cwd: opts.cwd, mcpServers: [] })
      : await client.request('session/new', { cwd: opts.cwd, mcpServers: [] })

    const sid = opts.nativeSessionId || (typeof sessionRes.sessionId === 'string' ? sessionRes.sessionId : '')
    if (!sid) throw new Error('Antigravity ACP 未返回有效 sessionId')
    client.sessionId = sid
    client.syncConfigOptions(sessionRes)
    await client.setConfig({
      model: opts.model,
      effort: opts.effort,
      permissionMode: opts.permissionMode,
    })
    if (cachedHealth && cachedHealth.value.status !== 'ready') cachedHealth = null
    return client
  } catch (err) {
    await client.close()
    throw err
  }
}

let cachedHealth: { at: number; value: AgyHealthStatus } | null = null

export async function discoverAgy(force = false): Promise<AgyHealthStatus> {
  if (!force && cachedHealth && Date.now() - cachedHealth.at < 60_000) {
    return cachedHealth.value
  }
  const binary = findAgyBinary()
  if (!binary) {
    return { installed: false, status: 'not_installed', models: [] }
  }
  const version = await readAgyVersion(binary)
  const dir = await mkdtemp(join(tmpdir(), 'agy-go-probe-'))
  try {
    const acp = await openAgyAcp({ cwd: dir })
    const value: AgyHealthStatus = {
      installed: true,
      binaryPath: binary,
      version: acp.version || version,
      status: 'ready',
      models: acp.availableModels,
      availableEfforts: acp.availableEfforts,
      currentModelId: acp.modelId,
      currentEffort: acp.effort,
    }
    await acp.close()
    cachedHealth = { at: Date.now(), value }
    return value
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const status = msg === 'LOGIN_REQUIRED' ? 'login_required' : 'error'
    const value: AgyHealthStatus = { installed: true, binaryPath: binary, version, status, models: [], error: msg }
    cachedHealth = { at: Date.now(), value }
    return value
  } finally {
    await safeRemoveDir(dir)
  }
}
