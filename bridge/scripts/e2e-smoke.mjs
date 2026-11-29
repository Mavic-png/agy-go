import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'

const tmpData = mkdtempSync(join(tmpdir(), 'agy-go-smoke-'))
process.env.AGY_GO_DATA_DIR = tmpData

const { startHubServer } = await import('../dist/server.js')
const handle = await startHubServer(17499)
const base = `http://127.0.0.1:${handle.port}`

try {
  const health = await (await fetch(`${base}/health`)).json()
  assert.equal(health.ok, true)

  const info = await (await fetch(`${base}/api/info?refresh=1`)).json()
  console.log('AGY STATUS:', info.agy.status, 'VERSION:', info.agy.version, 'BYPASS_ALLOWED:', info.allowBypassPermissions)
  assert.equal(info.agy.installed, true)
  assert.equal(info.allowBypassPermissions, false)

  // Verify CSRF / Origin / Content-Type / CSWSH protections
  const evilOriginRes = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ title: 'csrf-origin' }),
  })
  assert.equal(evilOriginRes.status, 403)

  const simpleCsrfRes = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ title: 'csrf-plain' }),
  })
  assert.equal(simpleCsrfRes.status, 415)

  const evilWsStatus = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${handle.port}/ws/global`, {
      headers: { Origin: 'https://evil.example' },
    })
    ws.once('unexpected-response', (_req, res) => resolve(res.statusCode))
    ws.once('open', () => { ws.close(); resolve(200) })
  })
  assert.equal(evilWsStatus, 403)

  // Cross-port local origin must NOT get token-free loopback bypass
  const crossPortRes = await fetch(`${base}/api/sessions`, {
    headers: { Origin: 'http://127.0.0.1:9999' },
  })
  assert.equal(crossPortRes.status, 401)

  // Non-existent cwd must be rejected
  const badCwdRes = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cwd: join(tmpData, 'does-not-exist-dir') }),
  })
  assert.equal(badCwdRes.status, 403)

  // Verify bypassPermissions is rejected by default
  const bypassRes = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'should-fail', permissionMode: 'bypassPermissions' }),
  })
  assert.equal(bypassRes.status, 403)

  // Verify pairing requires PC approval before token grants access
  const offer = await (
    await fetch(`${base}/api/pair/offer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  ).json()
  const claimed = await (
    await fetch(`${base}/api/pair/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairSecret: offer.pairSecret, name: 'Pixel Test', platform: 'android' }),
    })
  ).json()
  assert.equal(claimed.device.approved, false)

  // Unapproved token should be rejected with proxy header (simulating remote request)
  const unapprovedRes = await fetch(`${base}/api/sessions`, {
    headers: { Authorization: `Bearer ${claimed.token}`, 'X-Forwarded-For': '203.0.113.10' },
  })
  assert.equal(unapprovedRes.status, 401)

  // PC approves device
  const approveRes = await fetch(`${base}/api/devices/${claimed.device.deviceId}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  assert.equal(approveRes.status, 200)

  // Remote query ?token= must be rejected on WS upgrade
  const badWsStatus = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${handle.port}/ws/global?token=${claimed.token}`, {
      headers: { 'X-Forwarded-For': '203.0.113.10' },
    })
    ws.once('unexpected-response', (_req, res) => resolve(res.statusCode))
    ws.once('open', () => { ws.close(); resolve(200) })
  })
  assert.equal(badWsStatus, 401)

  // Issue single-use WS ticket and verify dual sync + replay rejection
  const { ticket } = await (
    await fetch(`${base}/api/ws-ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${claimed.token}`, 'X-Forwarded-For': '203.0.113.10' },
      body: '{}',
    })
  ).json()
  assert.ok(ticket.startsWith('wst_'))

  const created = await (
    await fetch(`${base}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${claimed.token}`, 'X-Forwarded-For': '203.0.113.10' },
      body: JSON.stringify({ title: '双端同步安全测试' }),
    })
  ).json()
  const sid = created.session.id

  const receivedA = []
  const receivedB = []
  const wsA = new WebSocket(`ws://127.0.0.1:${handle.port}/ws/${sid}`)
  const wsB = new WebSocket(`ws://127.0.0.1:${handle.port}/ws/${sid}?ticket=${ticket}`, {
    headers: { 'X-Forwarded-For': '203.0.113.10' },
  })
  await Promise.all([new Promise((r) => wsA.once('open', r)), new Promise((r) => wsB.once('open', r))])
  wsA.on('message', (d) => receivedA.push(JSON.parse(d.toString())))
  wsB.on('message', (d) => receivedB.push(JSON.parse(d.toString())))

  // Reusing the same single-use ticket must fail (401)
  const replayStatus = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${handle.port}/ws/${sid}?ticket=${ticket}`, {
      headers: { 'X-Forwarded-For': '203.0.113.10' },
    })
    ws.once('unexpected-response', (_req, res) => resolve(res.statusCode))
    ws.once('open', () => { ws.close(); resolve(200) })
  })
  assert.equal(replayStatus, 401)

  handle.hub.emit(sid, { type: 'user.message', id: 'm1', text: '安全加固同步消息', source: 'mobile' })
  handle.hub.emit(sid, { type: 'assistant.text.delta', text: 'Hel' })
  handle.hub.emit(sid, { type: 'assistant.text.delta', text: 'lo!' })
  handle.hub.emit(sid, { type: 'turn.end', turn: 1, reason: 'completed' })
  await new Promise((r) => setTimeout(r, 120))
  assert.ok(receivedA.some((m) => m.type === 'event' && m.envelope.event.text === '安全加固同步消息'))
  assert.ok(receivedB.some((m) => m.type === 'event' && m.envelope.event.text === '安全加固同步消息'))

  // Verify delta compaction wrote a single combined assistant.text.delta with startSeq on disk
  const diskEvents = handle.hub.store.readEvents(sid)
  const deltaEvents = diskEvents.filter((e) => e.event.type === 'assistant.text.delta')
  assert.equal(deltaEvents.length, 1)
  assert.equal(deltaEvents[0].event.text, 'Hello!')
  assert.equal(typeof deltaEvents[0].event.startSeq, 'number')

  // Verify session rename
  const renameRes = await (
    await fetch(`${base}/api/sessions/${sid}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '已重命名对话' }),
    })
  ).json()
  assert.equal(renameRes.session.title, '已重命名对话')

  // Verify revoking device immediately closes its active WS connection
  const wsBClosed = new Promise((resolve) => wsB.once('close', (code) => resolve(code)))
  const revokeRes = await fetch(`${base}/api/devices/${claimed.device.deviceId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  assert.equal(revokeRes.status, 200)
  assert.equal(await wsBClosed, 4001)

  console.log('✅ All security hardening, compaction & dual-WS sync checks PASSED!')
  wsA.close()
  wsB.close()
} finally {
  await handle.close()
  rmSync(tmpData, { recursive: true, force: true })
}
