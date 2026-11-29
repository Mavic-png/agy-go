import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseTranscriptLines } from './agyTranscript.js'
import { PushQueueManager } from './pushQueue.js'
import { listDirectory, getGitFileDiff } from './workspaceApi.js'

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
  })
})
