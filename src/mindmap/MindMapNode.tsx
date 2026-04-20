import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'

export type MindMapNodeData = {
  text: string
  isRoot: boolean
  hasChildren: boolean
  branchCollapsed: boolean
  todo?: boolean
  done?: boolean
  priority?: number
  color?: string
  textColor?: string
  startDate?: string
  endDate?: string
  onTextCommit: (text: string) => void
  onToggleCollapse: () => void
  onToggleTodo?: () => void
  onToggleDone?: () => void
  onRequestSelect?: () => void
  editing?: boolean
  onEndEdit?: () => void
}

export type MindFlowNode = Node<MindMapNodeData, 'mind'>

function bestTextColor(bg: string): { fg: string; muted: string } | null {
  // palette는 주로 #RRGGBB 형태이므로 우선 그 케이스만 정확히 처리
  const hex = bg.trim()
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex)
  if (!m) return null
  const n = parseInt(m[1], 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  // relative luminance (sRGB)
  const srgb = [r, g, b].map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const lum = 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2]
  const fg = lum > 0.5 ? '#0b0f1a' : '#ffffff'
  const muted = lum > 0.5 ? 'rgba(11, 15, 26, 0.72)' : 'rgba(255, 255, 255, 0.78)'
  return { fg, muted }
}

function rgbaFromHex(hex: string, alpha: number): string | null {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function MindMapNodeInner({ data, selected }: NodeProps<MindFlowNode>) {
  const [draft, setDraft] = useState(data.text)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setDraft(data.text)
  }, [data.text])

  useEffect(() => {
    if (data.editing) {
      // ReactFlow NodeWrapper가 마운트된 뒤 포커스가 안정적으로 잡히도록 다음 tick에 처리
      const t = requestAnimationFrame(() => inputRef.current?.focus())
      return () => cancelAnimationFrame(t)
    }
  }, [data.editing])

  const contrast = data.color ? bestTextColor(data.color) : null
  const explicitFg = data.textColor?.trim() ? data.textColor.trim() : null
  const explicitMuted =
    explicitFg && rgbaFromHex(explicitFg, 0.78) ? (rgbaFromHex(explicitFg, 0.78) as string) : undefined

  return (
    <div
      className={`mm-node ${data.isRoot ? 'mm-node--root' : ''}`}
      style={
        data.color
          ? ({
              backgroundColor: data.color,
              borderColor: data.color,
              color: explicitFg ?? contrast?.fg,
              ['--mm-node-muted' as unknown as string]: explicitMuted ?? contrast?.muted,
              outline: selected ? '2px solid var(--mm-accent)' : undefined,
              outlineOffset: selected ? 2 : undefined,
            } as CSSProperties)
          : selected
            ? { outline: '2px solid var(--mm-accent)', outlineOffset: 2 }
            : undefined
      }
      data-has-color={data.color ? '1' : undefined}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="mm-handle"
        style={data.isRoot ? { opacity: 0, pointerEvents: 'none' } : undefined}
      />
      {data.hasChildren ? (
        <button
          type="button"
          className="nodrag mm-node__collapse"
          aria-label={data.branchCollapsed ? '가지 펼치기' : '가지 접기'}
          title={data.branchCollapsed ? '펼치기' : '접기'}
          onClick={(e) => {
            e.stopPropagation()
            data.onToggleCollapse()
          }}
        >
          {data.branchCollapsed ? '▸' : '▾'}
        </button>
      ) : (
        <span className="mm-node__collapse-spacer" aria-hidden />
      )}
      <div className="mm-node__body">
        {(data.startDate || data.endDate) && (
          <div className="mm-node__dates" aria-label="일정">
            {data.startDate ?? '—'} ~ {data.endDate ?? '—'}
          </div>
        )}
        {data.editing ? (
          <input
            ref={inputRef}
            className="nodrag mm-node__input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (draft !== data.text) data.onTextCommit(draft)
              data.onEndEdit?.()
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                inputRef.current?.blur()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setDraft(data.text)
                data.onEndEdit?.()
              }
              e.stopPropagation()
            }}
          />
        ) : (
          <div className="mm-node__label">
            {typeof data.priority === 'number' ? <span className="mm-node__prio">{data.priority}</span> : null}
            {data.todo ? (
              <input
                type="checkbox"
                className="nodrag mm-node__todo"
                checked={Boolean(data.done)}
                onChange={() => data.onToggleDone?.()}
                onClick={(e) => e.stopPropagation()}
                aria-label="TODO"
              />
            ) : null}
            <span className={`mm-node__labelText ${data.todo && data.done ? 'mm-node__labelText--done' : ''}`}>
              {data.text}
            </span>
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="mm-handle" />
    </div>
  )
}

export const MindMapNode = memo(MindMapNodeInner)
