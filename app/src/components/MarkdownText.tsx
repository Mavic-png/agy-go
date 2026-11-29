import { Fragment, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'

function fallbackCopyText(text: string): boolean {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.focus()
  ta.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    document.body.removeChild(ta)
  }
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    let ok = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code)
        ok = true
      }
    } catch { /* fallback below */ }
    if (!ok) ok = fallbackCopyText(code)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    }
  }
  return (
    <div className="md-code-block">
      <div className="md-code-head">
        <span className="mono muted">{lang || 'code'}</span>
        <button
          className="btn sm ghost"
          style={{ padding: '2px 8px', fontSize: 11, color: copied ? 'var(--green)' : '#cbd5e1' }}
          onClick={() => void copy()}
        >
          {copied ? <><Check size={12} /> 已复制</> : <><Copy size={12} /> 复制</>}
        </button>
      </div>
      <pre className="md-code-pre"><code>{code}</code></pre>
    </div>
  )
}

function renderInline(line: string): ReactNode[] {
  const tokens: ReactNode[] = []
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>)]+)/g
  let last = 0
  let m: RegExpExecArray | null
  let idx = 0
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) tokens.push(line.slice(last, m.index))
    const raw = m[0]
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(<code key={idx++} className="md-inline-code">{raw.slice(1, -1)}</code>)
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(<strong key={idx++}>{raw.slice(2, -2)}</strong>)
    } else if (m[2] && m[3]) {
      tokens.push(<a key={idx++} href={m[3]} target="_blank" rel="noreferrer" className="md-link">{m[2]}</a>)
    } else {
      tokens.push(<a key={idx++} href={raw} target="_blank" rel="noreferrer" className="md-link">{raw}</a>)
    }
    last = m.index + raw.length
  }
  if (last < line.length) tokens.push(line.slice(last))
  return tokens
}

function renderTextSegment(segment: string, keyPrefix: string): ReactNode {
  const lines = segment.replace(/\r\n/g, '\n').split('\n')
  return lines.map((line, i) => {
    const key = `${keyPrefix}-${i}`
    const h = line.match(/^(#{1,6})\s+(.+)$/)
    if (h) {
      const level = h[1]!.length
      const size = level === 1 ? 16 : level === 2 ? 15 : 14
      return <div key={key} style={{ fontWeight: 700, fontSize: size, margin: '6px 0 2px' }}>{renderInline(h[2]!)}</div>
    }
    if (line.startsWith('> ')) {
      return <div key={key} className="md-quote">{renderInline(line.slice(2))}</div>
    }
    const li = line.match(/^(\s*[-*+]\s+|\s*\d+\.\s+)(.+)$/)
    if (li) {
      return <div key={key} style={{ paddingLeft: 12 }}>• {renderInline(li[2]!)}</div>
    }
    if (!line.trim()) return <div key={key} style={{ height: 6 }} />
    return <Fragment key={key}><div>{renderInline(line)}</div></Fragment>
  })
}

export function MarkdownText({ text }: { text: string }) {
  const parts: Array<{ type: 'text' | 'code'; lang?: string; content: string }> = []
  const fence = /```([^\r\n`]*)\r?\n([\s\S]*?)(?:```|$)/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = fence.exec(text)) !== null) {
    if (m.index > last) parts.push({ type: 'text', content: text.slice(last, m.index) })
    const rawInfo = (m[1] || '').trim().split(/\s+/)[0] || ''
    parts.push({ type: 'code', lang: rawInfo, content: m[2]!.replace(/\r?\n$/, '') })
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push({ type: 'text', content: text.slice(last) })
  return (
    <div className="md-body">
      {parts.map((p, i) =>
        p.type === 'code'
          ? <CodeBlock key={i} lang={p.lang || ''} code={p.content} />
          : <div key={i}>{renderTextSegment(p.content, `seg-${i}`)}</div>,
      )}
    </div>
  )
}
