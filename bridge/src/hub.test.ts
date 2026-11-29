import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage } from 'node:http'
import { parseTranscriptLines } from './agyTranscript.js'
import { isLoopbackHostHeader, resolveAllowedCorsOrigin } from './auth.js'
import { selectLanUrlsFromInterfaces } from './config.js'
import { PushQueueManager } from './pushQueue.js'
import { listDirectory, getGitFileDiff, isSensitivePath, parseGitStatusPorcelain } from './workspaceApi.js'

describe('bridge core modules', () => {
  it('parses official Antigravity 2.0 transcript JSONL accurately', () => {
    const sample = [
      JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: '2026-11-29T17:21:46Z',
        content: '<USER_REQUEST>\n帮我写一个安卓同步 App\n</USER_REQUEST>',
      }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        model: 'gemini-4-neon-xhigh',
        thinking: 'Checking requirements',
        content: '好的，马上开始搭建。',
      }),
    ].join('\n')
    const parsed = parseTranscriptLines(sample)
    assert.equal(parsed.title, '帮我写一个安卓同步 App')
    assert.equal(parsed.model, 'gemini-4-neon-xhigh')
    assert.equal(parsed.status, 'completed')
    assert.equal(parsed.items.length, 2)
  })

  it('delivers and acknowledges long-poll push notifications', async () => {
    const pq = new PushQueueManager()
    const token = 'test-pull-token-1234567890'
    pq.register(token)
    const pendingPull = pq.pull(token)
    pq.broadcast({
      sessionId: 's1',
      kind: 'decision',
      channelId: 'agy-decisions',
      title: '需要审批',
      body: 'npm test',
    })
    const received = await pendingPull
    assert.ok(received && received.length === 1)
    assert.equal(received[0]!.title, '需要审批')
    const afterAck = await Promise.race([
      pq.pull(token, [received[0]!.id]),
      new Promise<string>((r) => setTimeout(() => r('waiting'), 80)),
    ])
    assert.equal(afterAck, 'waiting')
    pq.unregister(token)
  })

  it('blocks sensitive credential directories from remote FS browsing', async () => {
    await assert.rejects(() => listDirectory(join(homedir(), '.ssh')), /禁止/)
    await assert.rejects(() => listDirectory(join(homedir(), '.gemini')), /禁止/)
  })

  it('rejects path traversal, absolute paths, and sensitive paths in getGitFileDiff', async () => {
    const cwd = process.cwd()
    assert.equal(await getGitFileDiff(cwd, '../package.json'), '')
    assert.equal(await getGitFileDiff(cwd, join(homedir(), '.ssh', 'id_rsa')), '')
    assert.equal(await getGitFileDiff(cwd, '.ssh/config'), '')
    assert.equal(await getGitFileDiff(cwd, '.gemini/settings.json'), '')
    assert.equal(await getGitFileDiff(cwd, '.agy-go/auth.json'), '')
    assert.equal(await getGitFileDiff(cwd, '.env'), '')
  })

  it('blocks credential files while permitting safe .env.example templates', () => {
    assert.equal(isSensitivePath(join(homedir(), '.agy-go', 'auth.json')), true)
    assert.equal(isSensitivePath('/repo/.env'), true)
    assert.equal(isSensitivePath('/repo/.env.local'), true)
    assert.equal(isSensitivePath('/repo/.npmrc'), true)
    assert.equal(isSensitivePath('/repo/.git-credentials'), true)
    assert.equal(isSensitivePath('/repo/.env.example'), false)
  })

  it('validates loopback Host headers and CORS origins (IPv6, Tailscale, same-host)', () => {
    assert.equal(isLoopbackHostHeader('127.0.0.1:17480'), true)
    assert.equal(isLoopbackHostHeader('localhost:17480'), true)
    assert.equal(isLoopbackHostHeader('[::1]:17480'), true)
    assert.equal(isLoopbackHostHeader('::1'), true)
    assert.equal(isLoopbackHostHeader('evil.example:17480'), false)
    assert.equal(isLoopbackHostHeader(undefined), false)

    const fakeReq = (origin: string, host: string, remoteAddress: string) =>
      ({ headers: { origin, host }, socket: { remoteAddress } }) as unknown as IncomingMessage

    assert.equal(resolveAllowedCorsOrigin(fakeReq('http://[::1]:17480', '[::1]:17480', '::1')), 'http://[::1]:17480')
    assert.equal(resolveAllowedCorsOrigin(fakeReq('http://100.88.1.2:17480', '100.88.1.2:17480', '100.88.1.3')), 'http://100.88.1.2:17480')
    assert.equal(resolveAllowedCorsOrigin(fakeReq('https://pc.tailnet.ts.net', 'pc.tailnet.ts.net', '100.88.1.3')), 'https://pc.tailnet.ts.net')
    assert.equal(resolveAllowedCorsOrigin(fakeReq('http://evil.example:17480', 'evil.example:17480', '127.0.0.1')), null)
  })

  it('parses unborn repos, non-ASCII filenames, and renames from git status porcelain', () => {
    const raw = [
      '## No commits yet on main',
      'A  docs/设计说明.md',
      'R  src/old.ts -> src/new.ts',
      '?? .env',
      ' M app/src/App.tsx',
    ].join('\n')
    const parsed = parseGitStatusPorcelain(raw)
    assert.equal(parsed.branch, 'main')
    assert.deepEqual(
      parsed.changes.map((c) => [c.status, c.path, c.staged]),
      [
        ['A', 'docs/设计说明.md', true],
        ['R', 'src/new.ts', true],
        ['M', 'app/src/App.tsx', false],
      ],
    )
  })

  it('excludes Mihomo/Clash 198.18.x.x TUN interfaces and prefers physical LAN IPs', () => {
    const urls = selectLanUrlsFromInterfaces(
      {
        Mihomo: [{ address: '198.18.0.1', netmask: '255.255.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '198.18.0.1/16' }],
        '以太网': [{ address: '192.168.1.113', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:01', internal: false, cidr: '192.168.1.113/24' }],
        '以太网 2': [{ address: '192.168.170.104', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:02', internal: false, cidr: '192.168.170.104/24' }],
      },
      17480,
    )
    assert.deepEqual(urls, ['http://192.168.1.113:17480', 'http://192.168.170.104:17480'])
  })
})
