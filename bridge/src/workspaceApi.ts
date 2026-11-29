import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import type { GitFileChange } from '@agy-go/protocol'
import { DATA_DIR } from './config.js'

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

const SENSITIVE_SEGMENT_RE = /^(\.agy-go|\.ssh|\.gemini|\.aws|\.gnupg|\.kube|\.azure|\.docker|\.config|\.npmrc|\.pypirc|\.netrc|\.git-credentials|auth\.json|appdata|\$recycle\.bin|system volume information)$/i
const SAFE_ENV_TEMPLATE_RE = /^\.env\.(example|sample|template|dist)$/i

export function isSensitivePath(target: string): boolean {
  const normTarget = resolve(target)
  const normDataDir = resolve(DATA_DIR)
  const dataPrefix = normDataDir.endsWith(sep) ? normDataDir : `${normDataDir}${sep}`
  if (
    normTarget.toLowerCase() === normDataDir.toLowerCase() ||
    normTarget.toLowerCase().startsWith(dataPrefix.toLowerCase())
  ) {
    return true
  }
  return target.split(/[\\/]+/).some((seg) => {
    if (!seg) return false
    if (SENSITIVE_SEGMENT_RE.test(seg)) return true
    if (/^\.env($|\.)/i.test(seg) && !SAFE_ENV_TEMPLATE_RE.test(seg)) return true
    return false
  })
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
    .filter((d) => !d.name.startsWith('$') && d.name !== 'node_modules' && d.name !== '.git' && !isSensitivePath(join(current, d.name)))
    .map((d) => ({ name: d.name, path: join(current, d.name), isDir: d.isDirectory() }))
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
    .slice(0, 200)
  const parentDir = dirname(current)
  const parent = parentDir === current ? (process.platform === 'win32' ? '' : null) : parentDir
  return { current, parent, entries }
}

function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  }
  return trimmed
}

export function parseGitStatusPorcelain(stdout: string): { branch: string | null; changes: GitFileChange[] } {
  let branch: string | null = null
  const changes: GitFileChange[] = []
  for (const rawLine of stdout.split(/\r?\n/)) {
    if (!rawLine) continue
    if (rawLine.startsWith('## ')) {
      const header = rawLine.slice(3).trim()
      const unborn = header.match(/^(?:No commits yet on|Initial commit on)\s+(.+)$/i)
      if (unborn) {
        branch = unborn[1]!.trim()
      } else if (header.startsWith('HEAD')) {
        branch = 'HEAD'
      } else {
        branch = header.split('...')[0]!.split(/\s+/)[0]!.trim() || null
      }
      continue
    }
    if (rawLine.length < 4) continue
    const x = rawLine[0]!
    const y = rawLine[1]!
    let filePath = rawLine.slice(3).trim()
    if ((x === 'R' || x === 'C' || y === 'R' || y === 'C') && filePath.includes(' -> ')) {
      filePath = filePath.split(' -> ').pop()!.trim()
    }
    filePath = unquoteGitPath(filePath)
    if (!filePath || isSensitivePath(filePath)) continue
    changes.push({
      path: filePath,
      status: (x !== ' ' && x !== '?' ? x : y).trim() || 'M',
      staged: x !== ' ' && x !== '?',
    })
  }
  return { branch, changes }
}

export async function getGitSummary(cwd: string): Promise<{ isGit: boolean; branch: string | null; changes: GitFileChange[] }> {
  const st = await runGit(cwd, ['-c', 'core.quotepath=false', 'status', '--porcelain', '-b'])
  if (!st.ok) return { isGit: false, branch: null, changes: [] }
  const { branch, changes } = parseGitStatusPorcelain(st.stdout)
  return { isGit: true, branch, changes }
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
  const unstaged = await runGit(rootReal, ['-c', 'core.quotepath=false', 'diff', '--', relPath])
  if (unstaged.stdout.trim()) return unstaged.stdout
  const staged = await runGit(rootReal, ['-c', 'core.quotepath=false', 'diff', '--cached', '--', relPath])
  if (staged.stdout.trim()) return staged.stdout
  try {
    const info = await stat(targetAbs)
    if (info.size > 256 * 1024) return '(文件过大，暂不预览)'
    return await readFile(targetAbs, 'utf8')
  } catch {
    return ''
  }
}
