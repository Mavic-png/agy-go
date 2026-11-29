import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHostProfile, parseQrPayload } from './hostProfile.ts'

describe('frontend host profile & QR parser', () => {
  it('parses JSON pairing QR payloads cleanly', () => {
    const parsed = parseQrPayload(JSON.stringify({
      hostName: 'Dev-PC',
      lanUrl: 'http://192.168.1.5:17480',
      lanUrls: ['http://192.168.1.5:17480', 'http://192.168.170.104:17480'],
      tunnelUrl: 'https://demo.trycloudflare.com',
      pairSecret: 'secret-abc',
    }))
    assert.deepEqual(parsed, {
      hostName: 'Dev-PC',
      lanUrl: 'http://192.168.1.5:17480',
      lanUrls: ['http://192.168.1.5:17480', 'http://192.168.170.104:17480'],
      tunnelUrl: 'https://demo.trycloudflare.com',
      pairSecret: 'secret-abc',
      token: undefined,
    })
  })

  it('parses URL pairing payloads and rejects malformed inputs safely', () => {
    const urlParsed = parseQrPayload('https://demo.trycloudflare.com/?pair=p123&token=t456')
    assert.deepEqual(urlParsed, {
      lanUrl: 'https://demo.trycloudflare.com',
      token: 't456',
      pairSecret: 'p123',
    })
    assert.equal(parseQrPayload(''), null)
    assert.equal(parseQrPayload('{bad json'), null)
    assert.equal(parseQrPayload('http://'), null)
    assert.equal(parseQrPayload('not-a-url'), null)
  })

  it('normalizes URLs and generates high-entropy pull tokens', () => {
    const profile = createHostProfile({
      name: '  ',
      url: ' https://demo.trycloudflare.com/// ',
      token: ' tok-xyz ',
      fallbackUrl: 'http://192.168.1.5:17480/',
    })
    assert.equal(profile.name, '我的电脑')
    assert.equal(profile.url, 'https://demo.trycloudflare.com')
    assert.equal(profile.token, 'tok-xyz')
    assert.equal(profile.fallbackUrl, 'http://192.168.1.5:17480')
    assert.match(profile.pullToken, /^[0-9a-f]{48}$/)
  })
})
