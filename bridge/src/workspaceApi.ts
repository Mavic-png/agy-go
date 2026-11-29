import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type { GitFileChange } from '@agy-go/protocol'

function runGit(cwd: string, args: string[]): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolveDone) => {
    const proc = spawn('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    let out = ''
    const timer = setTimeout(() => {
      try { proc.kill() } catch { /* ignore */ }
      resolveDone({ ok: false, stdout: '' })
    }, 5000)
    proc.stdout?.on('data', (c: Buffer) => { out += c.toString('utf8') })
    proc.on('exit', (code) => {
      clearTimeout(timer)
      resolveDone({ ok: code === 0, stdout: out })
    })
    proc.on('error', () => {
      clearTimeout(timer)
      resolveDone({ ok: false, stdout: '' })
    })
  })
}

const SENSITIVE_SEGMENT_RE = /^(\.ssh|\.gemini|\.aws|\.gnupg|\.kube|\.azure|\.docker|appdata|\$recycle\.bin|system volume information)$/i

function isSensitivePath(target: string): boolean {
  return target.split(/[\\/]+/).some((seg) => seg && SENSITIVE_SEGMENT_RE.test(seg))
}

export async function listDirectory(targetPath?: string): Promise<{
  current: string
  parent: string | null
  entries: Array<{ name: string; path: string; isDir: boolean }>
}> {
  if (!targetPath && process.platform === 'win32') {
    const drives: Array<{ name: string; path: string; isDir: boolean }> = []
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      const p = `${letter}:\\`
      if (existsSync(p)) drives.push({ name: p, path: p, isDir: true })
    }
    return { current: '', parent: null, entries: [{ name: '用户目录', path: homedir(), isDir: true }, ...drives] }
  }
  const current = resolve(targetPath || homedir())
  const currentReal = await realpath(current).catch(() => current)
  if (isSensitivePath(current) || isSensitivePath(currentReal)) {
    throw new Error('已禁止远程浏览系统或敏感凭据目录')
  }
  const raw = await readdir(current, { withFileTypes: true })
  const entries = raw
    .filter((d) => !d.name.startsWith('$') && d.name !== 'node_modules' && d.name !== '.git' && !SENSITIVE_SEGMENT_RE.test(d.name))
    .map((d) => ({ name: d.name, path: join(current, d.name), isDir: d.isDirectory() }))
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
    .slice(0, 200)
  const parentDir = dirname(current)
  const parent = parentDir === current ? (process.platform === 'win32' ? '' : null) : parentDir
  return { current, parent, entries }
}

export async function getGitSummary(cwd: string): Promise<{ isGit: boolean; branch: string | null; changes: GitFileChange[] }> {
  const b = await runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])
  if (!b.ok) return { isGit: false, branch: null, changes: [] }
  const st = await runGit(cwd, ['status', '--porcelain'])
  const changes: GitFileChange[] = []
  for (const line of st.stdout.split('\n')) {
    if (line.length < 4) continue
    const x = line[0]!
    const y = line[1]!
    const filePath = line.slice(3).trim()
    changes.push({
      path: filePath,
      status: (x !== ' ' && x !== '?' ? x : y).trim() || 'M',
      staged: x !== ' ' && x !== '?',
    })
  }
  return { isGit: true, branch: b.stdout.trim() || null, changes }
}

export async function getGitFileDiff(cwd: string, relPath: string): Promise<string> {
  if (!relPath || isAbsolute(relPath) || relPath.includes('..') || isSensitivePath(relPath)) return ''
  const rootReal = await realpath(cwd).catch(() => resolve(cwd))
  const rootPrefix = rootReal.endsWith(sep) ? rootReal : `${rootReal}${sep}`
  const targetAbs = resolve(rootReal, relPath)
  if (targetAbs !== rootReal && !targetAbs.startsWith(rootPrefix)) return ''
  try {
    const targetReal = await realpath(targetAbs)
    if (targetReal !== rootReal && !targetReal.startsWith(rootPrefix)) return ''
    if (isSensitivePath(targetReal)) return ''
  } catch {
    // Deleted/untracked file may not exist on disk; still allow git diff for tracked deletions
  }
  const unstaged = await runGit(rootReal, ['diff', '--', relPath])
  if (unstaged.stdout.trim()) return unstaged.stdout
  const staged = await runGit(rootReal, ['diff', '--cached', '--', relPath])
  if (staged.stdout.trim()) return staged.stdout
  try {
    const info = await stat(targetAbs)
    if (info.size > 256 * 1024) return '(文件过大，暂不预览)'
    return await readFile(targetAbs, 'utf8')
  } catch {
    return ''
  }
}
