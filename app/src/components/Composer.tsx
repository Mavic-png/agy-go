import { useEffect, useRef, useState } from 'react'
import type { ImageAttachment, SlashCommandInfo, SubmitPlacement } from '@agy-go/protocol'
import { processImageFiles } from '../lib/imageCompress'

interface Props {
  running: boolean
  commands: SlashCommandInfo[]
  supportsImages?: boolean
  onSend: (text: string, placement: SubmitPlacement, images: ImageAttachment[]) => boolean
  onCancel: () => void
}

export function Composer({ running, commands, supportsImages = true, onSend, onCancel }: Props) {
  const [text, setText] = useState('')
  const [images, setImages] = useState<ImageAttachment[]>([])
  const [notice, setNotice] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = textRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 110)}px`
  }, [text])

  const slashQuery = text.startsWith('/') && !text.includes(' ') ? text.slice(1).toLowerCase() : null
  const matchedCommands = slashQuery !== null
    ? commands.filter((c) => c.name.toLowerCase().includes(slashQuery)).slice(0, 6)
    : []

  const hasContent = Boolean(text.trim() || (supportsImages && images.length > 0))

  const submit = (placement: SubmitPlacement) => {
    const trimmed = text.trim()
    const validImages = supportsImages ? images : []
    if (!trimmed && validImages.length === 0) {
      if (!supportsImages && images.length > 0) setNotice('当前模型不支持图片输入，请输入文字内容')
      return
    }
    setNotice('')
    const ok = onSend(trimmed, placement, validImages)
    if (ok) {
      setText('')
      setImages([])
    }
  }

  const addFiles = async (list: File[]) => {
    if (!supportsImages) {
      setNotice('当前模型或 CLI 暂不支持图片输入')
      return
    }
    if (list.length === 0) return
    const { added, warning } = await processImageFiles(list)
    setNotice(warning)
    if (added.length > 0) setImages((prev) => [...prev, ...added].slice(0, 4))
  }

  return (
    <div className="composer-bar">
      {notice && (
        <div className="pill amber" style={{ justifyContent: 'space-between' }}>
          <span>{notice}</span>
          <button onClick={() => setNotice('')}>×</button>
        </div>
      )}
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
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            const list = e.target.files ? Array.from(e.target.files) : []
            e.target.value = ''
            void addFiles(list)
          }}
        />
        <button
          className="btn"
          disabled={!supportsImages}
          onClick={() => fileRef.current?.click()}
          title={supportsImages ? '添加图片（超 4MB 自动压缩，也支持粘贴截图）' : '当前模型暂不支持图片'}
        >
          📷
        </button>
        <textarea
          ref={textRef}
          className="input"
          rows={1}
          style={{ resize: 'none', maxHeight: 110, flex: 1, overflowY: 'auto' }}
          placeholder={running ? '运行中：输入指令可排队续发或打断…' : '输入指令或 /技能，支持粘贴截图…'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const pasted = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'))
            if (pasted.length > 0) {
              e.preventDefault()
              void addFiles(pasted)
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit(running ? 'followup' : 'turn')
            }
          }}
        />
        {running ? (
          <div style={{ display: 'flex', gap: 6 }}>
            {hasContent && (
              <>
                <button className="btn sm primary" onClick={() => submit('followup')}>排队</button>
                <button className="btn sm amber" onClick={() => submit('now')}>插队</button>
              </>
            )}
            <button className="btn sm danger" onClick={onCancel}>停止</button>
          </div>
        ) : (
          <button className="btn primary" disabled={!hasContent} onClick={() => submit('turn')}>
            发送
          </button>
        )}
      </div>
    </div>
  )
}
