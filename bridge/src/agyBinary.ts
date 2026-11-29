import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'

const ALLOWED_ENV =
  /^(HOME|USER|LOGNAME|SHELL|PATH|TMPDIR|TMP|TEMP|LANG|LANGUAGE|LC_\w+|TERM|USERPROFILE|HOMEDRIVE|HOMEPATH|LOCALAPPDATA|APPDATA|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|PROGRAMFILES(?:\(X86\))?|PROGRAMDATA|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|SSL_CERT_(FILE|DIR)|GEMINI_HOME|AGY_ADC_AUTH|GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_CLOUD_PROJECT|GOOGLE_CLOUD_LOCATION|AGY_CLI_AUTO_COMPACT_OVERRIDE)$/i

export function spawnCrossPlatform(binary: string, args: string[], options: SpawnOptions = {}): ChildProcess {
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(binary)) {
    const comspec = process.env.COMSPEC || 'cmd.exe'
    const quote = (s: string) => `"${s.replace(/"/g, '""')}"`
    const cmdLine = `"${[quote(binary), ...args.map(quote)].join(' ')}"`
    return spawn(comspec, ['/d', '/s', '/c', cmdLine], {
      ...options,
      windowsVerbatimArguments: true,
      windowsHide: true,
    })
  }
  return spawn(binary, args, { ...options, windowsHide: true })
}

export function findAgyBinary(env: NodeJS.ProcessEnv = process.env): string | null {
  const dirs = (env.PATH || '').split(delimiter).filter((d) => d && isAbsolute(d))
  dirs.push(join(homedir(), '.local', 'bin'))
  if (process.platform === 'win32' && env.LOCALAPPDATA) {
    dirs.push(join(env.LOCALAPPDATA, 'agy', 'bin'))
    dirs.push(join(env.LOCALAPPDATA, 'Programs', 'agy'))
  }
  const names = process.platform === 'win32' ? ['agy.exe', 'agy.cmd', 'agy'] : ['agy']
  for (const dir of dirs) {
    for (const name of names) {
      const full = join(dir, name)
      if (existsSync(full)) return full
    }
  }
  return null
}

export function buildCleanAgyEnv(cwd: string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = { PWD: cwd }
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === 'string' && ALLOWED_ENV.test(k)) out[k] = v
  }
  return out
}

export async function killProcessTree(proc: ChildProcess): Promise<void> {
  if (!proc.pid || proc.exitCode !== null) return
  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      const killer = spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      })
      killer.on('exit', () => resolve())
      killer.on('error', () => resolve())
    })
  }
  if (proc.exitCode === null) {
    try { proc.kill('SIGKILL') } catch { /* already dead */ }
  }
}

export async function safeRemoveDir(dir: string): Promise<void> {
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 })
  } catch { /* ignore transient Windows EBUSY locks */ }
}

export async function readAgyVersion(binary: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const proc = spawnCrossPlatform(binary, ['--version'], {
      cwd: tmpdir(),
      env: buildCleanAgyEnv(tmpdir()),
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let out = ''
    const timer = setTimeout(() => {
      void killProcessTree(proc)
      resolve(undefined)
    }, 5000)
    proc.stdout?.on('data', (chunk: Buffer) => { out += chunk.toString('utf8') })
    proc.on('exit', () => {
      clearTimeout(timer)
      const m = out.match(/\b(\d+\.\d+\.\d+)\b/)
      resolve(m?.[1])
    })
    proc.on('error', () => {
      clearTimeout(timer)
      resolve(undefined)
    })
  })
}
