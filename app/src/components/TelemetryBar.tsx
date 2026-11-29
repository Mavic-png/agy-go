import { GitCompareArrows } from 'lucide-react'
import type { ModelInfo, PermissionMode } from '@agy-go/protocol'
import type { SessionViewState } from '@agy-go/projector'

interface Props {
  state: SessionViewState
  models: ModelInfo[]
  availableEfforts: string[]
  allowBypass: boolean
  onConfig: (patch: { model?: string; effort?: string; permissionMode?: PermissionMode }) => void
  onOpenDiff: () => void
}

const BASE_MODES: Array<{ id: PermissionMode; label: string }> = [
  { id: 'default', label: '询问审批' },
  { id: 'acceptEdits', label: '自动改文件' },
  { id: 'auto', label: '自动模式' },
  { id: 'plan', label: '规划模式' },
]

export function TelemetryBar({ state, models, availableEfforts, allowBypass, onConfig, onOpenDiff }: Props) {
  const modes = allowBypass ? [...BASE_MODES, { id: 'bypassPermissions' as PermissionMode, label: '跳过审批' }] : BASE_MODES
  const ctxPct = state.contextUsage?.size
    ? Math.min(100, Math.round((state.contextUsage.used / state.contextUsage.size) * 100))
    : 0
  const ctxColor = ctxPct > 85 ? 'var(--red)' : ctxPct > 65 ? 'var(--amber)' : 'var(--blue)'

  return (
    <div className="telemetry">
      <select
        className="pill"
        value={state.model || ''}
        onChange={(e) => e.target.value && onConfig({ model: e.target.value })}
        aria-label="模型"
      >
        {!state.model && <option value="">默认模型</option>}
        {state.model && !models.some((m) => m.id === state.model) && (
          <option value={state.model}>{state.model}</option>
        )}
        {models.map((m) => (
          <option key={m.id} value={m.id}>{m.name}</option>
        ))}
      </select>

      {(availableEfforts.length > 0 || state.effort) && (
        <select
          className="pill"
          value={state.effort || ''}
          onChange={(e) => e.target.value && onConfig({ effort: e.target.value })}
          aria-label="思考强度"
        >
          {!state.effort && <option value="">思考: 默认</option>}
          {state.effort && !availableEfforts.includes(state.effort) && (
            <option value={state.effort}>思考: {state.effort}</option>
          )}
          {availableEfforts.map((eff) => (
            <option key={eff} value={eff}>思考: {eff}</option>
          ))}
        </select>
      )}

      <select
        className="pill"
        value={state.permissionMode}
        onChange={(e) => onConfig({ permissionMode: e.target.value as PermissionMode })}
        aria-label="权限模式"
      >
        {modes.map((m) => (
          <option key={m.id} value={m.id}>{m.label}</option>
        ))}
      </select>

      {state.contextUsage && (
        <span className="pill mono" title="上下文窗口占用">
          <span className="ctx-track">
            <span className="ctx-fill" style={{ width: `${ctxPct}%`, background: ctxColor }} />
          </span>
          {ctxPct}%
        </span>
      )}

      {state.tps !== undefined && (
        <span className={`pill mono ${state.tps >= 40 ? 'green' : state.tps >= 18 ? 'amber' : 'red'}`}>
          {state.tps} tok/s
        </span>
      )}

      <button className="btn sm" style={{ marginLeft: 'auto', flexShrink: 0 }} onClick={onOpenDiff}>
        <GitCompareArrows size={13} /> Diff
      </button>
    </div>
  )
}
