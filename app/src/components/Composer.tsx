import { useRef, useState } from 'react'
import type { ImageAttachment, SlashCommandInfo, SubmitPlacement } from '@agy-go/protocol'

interface Props {
  running: boolean
  commands: SlashCommandInfo[]
  onSend: (text: string, placement: SubmitPlacement, images: ImageAttachment[]) => void
  onCancel: () => void
}

export function Composer({ running, commands, onSend, onCancel }: Props) {
  const [text, setText] = useState('')
  const [images, setImages] = useState<ImageAttachment[]>([])
  const fileRef = useRef<HTMLInputElement>(null)

  const slashQuery = text.startsWith('/') && !text.includes(' ') ? text.slice(1).toLowerCase() : null
  const matchedCommands = slashQuery !== null
    ? commands.filter((c) => c.name.toLowerCase().includes(slashQuery)).slice(0, 6)
    : []

  const submit = (placement: SubmitPlacement) => {
    const trimmed = text.trim()
    if (!trimmed && images.length === 0) return
    onSend(trimmed, placement, images)
    setText('')
    setImages([])
  }

  const onFiles = async (files: FileList | null) => {
    if (!files) return
    const next: ImageAttachment[] = []
    for (const f of Array.from(files).slice(0, 4)) {
      if (!f.type.startsWith('image/') || f.size > 4 * 1024 * 1024) continue
      const buf = await f.arrayBuffer()
      let bin = ''
      const bytes = new Uint8Array(buf)
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!)
      next.push({ name: f.name, mimeType: f.type, dataBase64: btoa(bin) })
    }
    setImages((prev) => [...prev, ...next].slice(0, 4))
  }

  return (
    <div className="composer-bar">
      {matchedCommands.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {matchedCommands.map((c) => (
            <button key={c.name} className="btn sm" onClick={() => setText(`/${c.name} `)}>
              <span className="mono">/{c.name}</span>
              {c.description && <span className="muted">{c.description.slice(0, 20)}</span>}
            </button>
          ))}
        </div>
      )}
      {images.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {images.map((img, idx) => (
            <span key={idx} className="pill">
              🖼️ {img.name.slice(0, 18)}
              <button onClick={() => setImages((p) => p.filter((_, i) => i !== idx))}>×</button>
            </span>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <input ref={fileRef} type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={(e) => void onFiles(e.target.files)} />
        <button className="btn" onClick={() => fileRef.current?.click()} title="添加图片">📷</button>
        <textarea
          className="input"
          rows={1}
          style={{ resize: 'none', maxHeight: 110, flex: 1 }}
          placeholder={running ? '运行中：输入指令可排队续发或打断…' : '输入指令或 /技能，电脑与手机实时同步…'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit(running ? 'followup' : 'turn')
            }
          }}
        />
        {running ? (
          <div style={{ display: 'flex', gap: 6 }}>
            {text.trim() && (
              <>
                <button className="btn sm primary" onClick={() => submit('followup')}>排队</button>
                <button className="btn sm amber" onClick={() => submit('now')}>插队</button>
              </>
            )}
            <button className="btn sm danger" onClick={onCancel}>停止</button>
          </div>
        ) : (
          <button className="btn primary" disabled={!text.trim() && images.length === 0} onClick={() => submit('turn')}>
            发送
          </button>
        )}
      </div>
    </div>
  )
}
