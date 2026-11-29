import type { ImageAttachment } from '@agy-go/protocol'

const MAX_BYTES = 4 * 1024 * 1024
const MAX_EDGE = 1920

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

async function compressImage(file: File): Promise<ImageAttachment | null> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('无法解码图片'))
      el.src = url
    })
    const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height, 1))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.width * scale))
    canvas.height = Math.max(1, Math.round(img.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85))
    if (!blob || blob.size > MAX_BYTES) return null
    const buf = await blob.arrayBuffer()
    const base = file.name.replace(/\.[^.]+$/, '') || 'photo'
    return { name: `${base}.jpg`, mimeType: 'image/jpeg', dataBase64: bytesToBase64(new Uint8Array(buf)) }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function processImageFiles(
  files: File[],
): Promise<{ added: ImageAttachment[]; warning: string }> {
  const added: ImageAttachment[] = []
  const skipped: string[] = []
  for (const f of files.slice(0, 4)) {
    if (!f.type.startsWith('image/')) continue
    try {
      if (f.size <= MAX_BYTES) {
        const buf = await f.arrayBuffer()
        added.push({ name: f.name || 'image.png', mimeType: f.type, dataBase64: bytesToBase64(new Uint8Array(buf)) })
      } else {
        const compressed = await compressImage(f)
        if (compressed) added.push(compressed)
        else skipped.push(f.name || '图片')
      }
    } catch {
      skipped.push(f.name || '图片')
    }
  }
  const warning = skipped.length > 0 ? `已跳过无法压缩到 4MB 以内的图片：${skipped.join(', ')}` : ''
  return { added, warning }
}
