import { Capacitor, registerPlugin } from '@capacitor/core'

export interface AgyDutyPluginApi {
  startDuty(opts: {
    serverUrl: string
    fallbackUrl?: string
    authToken: string
    pullToken: string
    hostName: string
  }): Promise<{ ok: boolean; error?: string }>
  stopDuty(): Promise<{ ok: boolean }>
  getDutyStatus(): Promise<{ running: boolean; lastPollAt?: number; lastError?: string }>
  scanQrCode(): Promise<{ content?: string; cancelled?: boolean }>
  requestBatteryExemption(): Promise<{ requested: boolean }>
  getLaunchSession(): Promise<{ sessionId?: string }>
  exitApp(): Promise<{ ok: boolean }>
  addListener(eventName: 'notificationTap', cb: (data: { sessionId: string }) => void): Promise<{ remove: () => void }>
  addListener(eventName: 'backButton', cb: () => void): Promise<{ remove: () => void }>
}

const AgyDuty = registerPlugin<AgyDutyPluginApi>('AgyDuty')

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

export async function startAndroidDuty(opts: {
  serverUrl: string
  fallbackUrl?: string
  authToken: string
  pullToken: string
  hostName: string
}): Promise<{ ok: boolean; error?: string }> {
  if (!isNativeAndroid()) return { ok: false, error: '仅安卓客户端支持后台值守' }
  try {
    const res = await AgyDuty.startDuty(opts)
    return { ok: Boolean(res.ok), error: res.error }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '启动值守服务失败' }
  }
}

export async function stopAndroidDuty(): Promise<void> {
  if (!isNativeAndroid()) return
  try { await AgyDuty.stopDuty() } catch { /* ignore */ }
}

export async function getAndroidDutyStatus(): Promise<{ running: boolean; lastPollAt?: number; lastError?: string }> {
  if (!isNativeAndroid()) return { running: false }
  try { return await AgyDuty.getDutyStatus() } catch { return { running: false } }
}

export async function scanAndroidQr(): Promise<string | null> {
  if (!isNativeAndroid()) return null
  try {
    const res = await AgyDuty.scanQrCode()
    return res.content || null
  } catch {
    return null
  }
}

export async function requestAndroidBatteryExemption(): Promise<void> {
  if (!isNativeAndroid()) return
  try { await AgyDuty.requestBatteryExemption() } catch { /* ignore */ }
}

export async function subscribeNotificationTap(onSession: (sessionId: string) => void): Promise<() => void> {
  if (!isNativeAndroid()) return () => {}
  try {
    const launch = await AgyDuty.getLaunchSession()
    if (launch.sessionId) onSession(launch.sessionId)
    const handle = await AgyDuty.addListener('notificationTap', (d) => {
      if (d.sessionId) onSession(d.sessionId)
    })
    return () => handle.remove()
  } catch {
    return () => {}
  }
}

export async function subscribeBackButton(onBack: () => void): Promise<() => void> {
  if (!isNativeAndroid()) return () => {}
  try {
    const handle = await AgyDuty.addListener('backButton', () => onBack())
    return () => handle.remove()
  } catch {
    return () => {}
  }
}

export async function exitAndroidApp(): Promise<void> {
  if (!isNativeAndroid()) return
  try { await AgyDuty.exitApp() } catch { /* ignore */ }
}
