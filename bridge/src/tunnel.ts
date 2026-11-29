import type { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { spawnCrossPlatform } from './agyBinary.js'

const QUICK_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i

export type TunnelStatus = 'off' | 'starting' | 'ready' | 'error'

function findCloudflared(): string | null {
  const names = process.platform === 'win32' ? ['cloudflared.exe', 'cloudflared.cmd'] : ['cloudflared']
  const dirs = (process.env.PATH || '').split(delimiter).filter(Boolean)
  if (process.platform === 'win32') {
    dirs.push('F:\\tools', 'C:\\Program Files\\cloudflared', join(process.env.LOCALAPPDATA || '', 'cloudflared'))
  }
  for (const dir of dirs) {
    for (const name of names) {
      const full = join(dir, name)
      if (existsSync(full)) return full
    }
  }
  return null
}

export class TunnelManager {
  private proc: ChildProcess | null = null
  status: TunnelStatus = 'off'
  url: string | null = null
  error?: string

  async start(
    localPort: number,
    token?: string,
    publicUrl?: string,
  ): Promise<{ status: TunnelStatus; url: string | null; error?: string }> {
    await this.stop()
    const bin = findCloudflared()
    if (!bin) {
      this.status = 'error'
      this.error = '未检测到 cloudflared，请安装 cloudflared 或改用局域网 / Tailscale 直连。'
      return { status: this.status, url: null, error: this.error }
    }
    if (token && !/^[A-Za-z0-9._=-]{16,2048}$/.test(token)) {
      this.status = 'error'
      this.error = 'Named Tunnel Token 格式无效'
      return { status: this.status, url: null, error: this.error }
    }
    this.status = 'starting'
    const normalizedPublicUrl = publicUrl?.trim().replace(/\/+$/, '') || null
    this.url = token && normalizedPublicUrl && /^https?:\/\//i.test(normalizedPublicUrl) ? normalizedPublicUrl : null
    this.error = undefined
    const args = token
      ? ['tunnel', '--no-autoupdate', 'run', '--token', token]
      : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${localPort}`]
    const proc = spawnCrossPlatform(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    this.proc = proc

    return new Promise((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        resolve({ status: this.status, url: this.url, error: this.error })
      }
      const timer = setTimeout(() => {
        if (token && this.proc === proc) {
          this.status = 'ready'
          finish()
        } else {
          this.status = 'error'
          this.error = 'Cloudflare 隧道启动超时'
          finish()
        }
      }, 20_000)

      const onData = (buf: Buffer) => {
        const text = buf.toString('utf8')
        const match = text.match(QUICK_URL_RE)
        if (match && !this.url) {
          this.url = match[0]
          this.status = 'ready'
          clearTimeout(timer)
          finish()
        } else if (token && /Registered tunnel connection/i.test(text)) {
          this.status = 'ready'
          clearTimeout(timer)
          finish()
        }
      }
      proc.stdout?.on('data', onData)
      proc.stderr?.on('data', onData)
      proc.on('exit', (code) => {
        clearTimeout(timer)
        if (this.proc === proc) this.proc = null
        if (this.status !== 'off') {
          this.status = 'error'
          this.error = `cloudflared 已退出 (code ${code ?? 'unknown'})`
        }
        finish()
      })
    })
  }

  async stop(): Promise<void> {
    this.status = 'off'
    this.url = null
    this.error = undefined
    if (this.proc) {
      const p = this.proc
      this.proc = null
      try { p.kill() } catch { /* ignore */ }
    }
  }
}
