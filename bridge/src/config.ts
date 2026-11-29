import { chmodSync, mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { homedir, hostname, networkInterfaces } from 'node:os'
import { join, resolve } from 'node:path'

export const HUB_VERSION = '0.1.0'
export const DEFAULT_PORT = Number(process.env.AGY_GO_PORT || 17480)
export const DATA_DIR = resolve(process.env.AGY_GO_DATA_DIR || join(homedir(), '.agy-go'))
export const SESSIONS_DIR = join(DATA_DIR, 'sessions')

export function ensureDataDirs(): void {
  mkdirSync(DATA_DIR, { recursive: true })
  mkdirSync(SESSIONS_DIR, { recursive: true })
}

export function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!existsSync(filePath)) return fallback
    return JSON.parse(readFileSync(filePath, 'utf8')) as T
  } catch {
    return fallback
  }
}

export function writeJsonAtomic(filePath: string, data: unknown, mode?: number): void {
  ensureDataDirs()
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), mode ? { encoding: 'utf8', mode } : 'utf8')
  if (mode) {
    try { chmodSync(tmp, mode) } catch { /* Windows ignores POSIX chmod */ }
  }
  renameSync(tmp, filePath)
}

export function getHostName(): string {
  return process.env.AGY_GO_HOST_NAME?.trim() || hostname()
}

const VIRTUAL_IFACE_RE =
  /vEthernet|WSL|Hyper-V|VirtualBox|VMware|Docker|Loopback|Tailscale|Mihomo|Clash|Meta|Sing-?box|Wintun|WireGuard|OpenVPN|TAP|TUN|ZeroTier|Hamachi|Radmin|NordLynx|VPN/i
const BOGON_OR_FAKEIP_RE = /^(198\.1[89]\.|169\.254\.)/
const PRIVATE_LAN_RE = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/

export function selectLanUrlsFromInterfaces(
  nets: ReturnType<typeof networkInterfaces>,
  port: number,
): string[] {
  const lanPrimary: string[] = []
  const otherPhysical: string[] = []
  const virtualSecondary: string[] = []
  for (const [name, entries] of Object.entries(nets)) {
    if (!entries) continue
    const isVirtual = VIRTUAL_IFACE_RE.test(name)
    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal) continue
      if (BOGON_OR_FAKEIP_RE.test(info.address)) continue
      const url = `http://${info.address}:${port}`
      if (isVirtual) virtualSecondary.push(url)
      else if (PRIVATE_LAN_RE.test(info.address)) lanPrimary.push(url)
      else otherPhysical.push(url)
    }
  }
  return [...lanPrimary, ...otherPhysical, ...virtualSecondary]
}

export function getLanUrls(port: number): string[] {
  return selectLanUrlsFromInterfaces(networkInterfaces(), port)
}

export function resolveWebDistDir(): string {
  const candidates = [
    process.env.AGY_GO_WEB_DIST || '',
    resolve(import.meta.dirname, '../../app/dist'),
    resolve(process.cwd(), 'app/dist'),
  ].filter(Boolean)
  for (const dir of candidates) {
    if (existsSync(join(dir, 'index.html'))) return dir
  }
  return candidates[0] || resolve(process.cwd(), 'app/dist')
}
