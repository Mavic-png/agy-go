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
  console.log('AGY STATUS:', info.agy.status, 'VERSION:', info.agy.version, 'MODELS:', info.agy.models.length)
  assert.equal(info.agy.installed, true)

  const official = await (await fetch(`${base}/api/official/conversations?limit=5`)).json()
  console.log('OFFICIAL MIRROR COUNT:', official.conversations.length)
  assert.ok(Array.isArray(official.conversations))

  const offer = await (await fetch(`${base}/api/pair/offer`, { method: 'POST' })).json()
  assert.ok(offer.pairSecret && offer.qrDataUrl.startsWith('data:image/png'))

  const claimed = await (
    await fetch(`${base}/api/pair/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairSecret: offer.pairSecret, name: 'Pixel Test', platform: 'android' }),
    })
  ).json()
  assert.ok(claimed.token.startsWith('agyd_'))

  const created = await (
    await fetch(`${base}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${claimed.token}` },
      body: JSON.stringify({ title: '双端同步测试' }),
    })
  ).json()
  const sid = created.session.id

  const receivedA = []
  const receivedB = []
  const wsA = new WebSocket(`ws://127.0.0.1:${handle.port}/ws/${sid}`)
  const wsB = new WebSocket(`ws://127.0.0.1:${handle.port}/ws/${sid}?token=${claimed.token}`)
  await Promise.all([
    new Promise((r) => wsA.once('open', r)),
    new Promise((r) => wsB.once('open', r)),
  ])
  wsA.on('message', (d) => receivedA.push(JSON.parse(d.toString())))
  wsB.on('message', (d) => receivedB.push(JSON.parse(d.toString())))

  handle.hub.emit(sid, { type: 'user.message', id: 'm1', text: '同步测试消息', source: 'mobile' })
  await new Promise((r) => setTimeout(r, 120))

  assert.ok(receivedA.some((m) => m.type === 'event' && m.envelope.event.text === '同步测试消息'))
  assert.ok(receivedB.some((m) => m.type === 'event' && m.envelope.event.text === '同步测试消息'))
  console.log('✅ PC + Android dual-WS sync verified!')
  wsA.close()
  wsB.close()
} finally {
  await handle.close()
  rmSync(tmpData, { recursive: true, force: true })
}
