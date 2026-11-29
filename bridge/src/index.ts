import QRCode from 'qrcode'
import { DEFAULT_PORT, getHostName, getLanUrls } from './config.js'
import { discoverAgy } from './agyAcp.js'
import { startHubServer } from './server.js'

async function main(): Promise<void> {
  const port = Number(process.argv[2] || DEFAULT_PORT)
  const handle = await startHubServer(port)
  const lanUrls = getLanUrls(handle.port)
  const primaryLan = lanUrls[0] || `http://127.0.0.1:${handle.port}`

  console.log(`\n🚀 AGY Go Sync Hub v0.1.0 已启动`)
  console.log(`   电脑工作台: http://127.0.0.1:${handle.port}`)
  console.log(`   局域网地址: ${lanUrls.length ? lanUrls.join(' / ') : primaryLan}`)
  console.log(`   局域网令牌: ${handle.auth.getLanToken()}`)

  const offer = handle.auth.createPairingOffer(primaryLan, handle.tunnel.url, getHostName(), lanUrls.slice(1, 4))
  try {
    const qrText = await QRCode.toString(offer.qrPayload, { type: 'terminal', small: true })
    console.log('\n📱 用安卓 AGY Go App 扫码连接（5 分钟内有效）：\n')
    console.log(qrText)
  } catch { /* ignore qr render error */ }

  void discoverAgy().then((agy) => {
    console.log(
      agy.status === 'ready'
        ? `✅ Antigravity CLI ${agy.version || ''} 就绪（模型数: ${agy.models.length}）`
        : `⚠️ Antigravity CLI 状态: ${agy.status}${agy.error ? ` (${agy.error})` : ''}`,
    )
  })

  const stop = async () => {
    await handle.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void stop())
  process.on('SIGTERM', () => void stop())
}

void main()
