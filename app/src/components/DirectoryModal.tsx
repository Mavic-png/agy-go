import { useEffect, useState } from 'react'
import { ChevronUp, Folder, FolderOpen, X } from 'lucide-react'
import type { ApiClient } from '../lib/api'

interface Props {
  client: ApiClient
  initialPath?: string
  onSelect: (path: string) => void
  onClose: () => void
}

export function DirectoryModal({ client, initialPath, onSelect, onClose }: Props) {
  const [current, setCurrent] = useState(initialPath || '')
  const [parent, setParent] = useState<string | null>(null)
  const [entries, setEntries] = useState<Array<{ name: string; path: string; isDir: boolean }>>([])
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setError('')
    const q = current ? `?path=${encodeURIComponent(current)}` : ''
    client
      .get<{ current: string; parent: string | null; entries: Array<{ name: string; path: string; isDir: boolean }> }>(`/api/fs/list${q}`)
      .then((res) => {
        if (!active) return
        setParent(res.parent)
        setEntries(res.entries.filter((e) => e.isDir))
      })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : String(err)) })
    return () => { active = false }
  }, [client, current])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="topbar">
          <div className="topbar-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FolderOpen size={16} style={{ color: 'var(--brand)' }} />
            <span>选择电脑项目目录</span>
          </div>
          <button className="btn ghost icon" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </div>
        <div style={{ padding: '8px 14px', display: 'flex', gap: 8, alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
          {parent !== null && (
            <button className="btn sm" onClick={() => setCurrent(parent)}><ChevronUp size={14} /> 上一级</button>
          )}
          <span className="mono muted" style={{ fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {current || '磁盘驱动器'}
          </span>
          {current && (
            <button className="btn sm primary" onClick={() => { onSelect(current); onClose() }}>选定</button>
          )}
        </div>
        <div className="scroll" style={{ padding: 14 }}>
          {error && <div className="pill red" style={{ marginBottom: 8 }}>{error}</div>}
          {entries.map((item) => (
            <div
              key={item.path}
              className="card clickable"
              style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
              onClick={() => setCurrent(item.path)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                <Folder size={15} style={{ color: 'var(--brand)', flexShrink: 0 }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>
              </span>
              <button
                className="btn sm"
                onClick={(e) => { e.stopPropagation(); onSelect(item.path); onClose() }}
              >
                选择
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
