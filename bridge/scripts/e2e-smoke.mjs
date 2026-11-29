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

  // Verify bypassPermissions is rejected by default
  const bypassRes = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'should-fail', permissionMode: 'bypassPermissions' }),
  })
  assert.equal(bypassRes.status, 403)

  // Verify pairing requires PC approval before token grants access
  const offer = await (await fetch(`${base}/api/pair/offer`, { method: 'POST' })).json()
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
  const approveRes = await fetch(`${base}/api/devices/${claimed.device.deviceId}/approve`, { method: 'POST' })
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
      headers: { Authorization: `Bearer ${claimed.token}`, 'X-Forwarded-For': '203.0.113.10' },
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
  await new Promise((r) => setTimeout(r, 120))
  assert.ok(receivedA.some((m) => m.type === 'event' && m.envelope.event.text === '安全加固同步消息'))
  assert.ok(receivedB.some((m) => m.type === 'event' && m.envelope.event.text === '安全加固同步消息'))
  console.log('✅ All security hardening & dual-WS sync checks PASSED!')
  wsA.close()
  wsB.close()
} finally {
  await handle.close()
  rmSync(tmpData, { recursive: true, force: true })
}
