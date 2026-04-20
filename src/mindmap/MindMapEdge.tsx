import { BaseEdge, getBezierPath, type EdgeProps } from '@xyflow/react'
import type { EdgeStyle } from './types'

type Pt = { x: number; y: number }

function dist(a: Pt, b: Pt): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  return Math.hypot(dx, dy)
}

function roundOrthogonalPath(points: Pt[], radius: number): string {
  if (points.length < 2) return ''
  if (points.length === 2) return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`

  const r = Math.max(0, radius)
  let d = `M ${points[0].x} ${points[0].y}`

  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1]
    const cur = points[i]
    const next = points[i + 1]

    const len1 = dist(prev, cur)
    const len2 = dist(cur, next)
    const rr = Math.min(r, len1 / 2, len2 / 2)

    if (rr <= 0) {
      d += ` L ${cur.x} ${cur.y}`
      continue
    }

    const vx1 = (cur.x - prev.x) / (len1 || 1)
    const vy1 = (cur.y - prev.y) / (len1 || 1)
    const vx2 = (next.x - cur.x) / (len2 || 1)
    const vy2 = (next.y - cur.y) / (len2 || 1)

    const p1 = { x: cur.x - vx1 * rr, y: cur.y - vy1 * rr }
    const p2 = { x: cur.x + vx2 * rr, y: cur.y + vy2 * rr }

    d += ` L ${p1.x} ${p1.y} Q ${cur.x} ${cur.y} ${p2.x} ${p2.y}`
  }

  const last = points[points.length - 1]
  d += ` L ${last.x} ${last.y}`
  return d
}

function orthogonalPoints(sourceX: number, sourceY: number, targetX: number, targetY: number): Pt[] {
  const dx = targetX - sourceX
  const sign = dx >= 0 ? 1 : -1

  // velog 글처럼 path를 직접 만들되, 마인드맵 특성(부모→자식 방향)에서
  // 분기부가 안정적으로 보이게 "부모 핸들에서 일정 거리"를 먼저 뻗게 합니다.
  const stem = 28
  const xStem = sourceX + sign * stem

  // 너무 가까우면 중앙에서 꺾는 대신, 그냥 2번 꺾기만 유지 (겹침/루프 방지)
  const close = Math.abs(dx) < stem * 2 + 8
  const xMid = close ? (sourceX + targetX) / 2 : xStem

  return [
    { x: sourceX, y: sourceY },
    { x: xMid, y: sourceY },
    { x: xMid, y: targetY },
    { x: targetX, y: targetY },
  ]
}

export function MindMapEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  style,
  data,
}: EdgeProps) {
  const s = (data as { edgeStyle?: EdgeStyle } | undefined)?.edgeStyle
  const edgeStyle: EdgeStyle = s ?? { path: 'straight', width: 2, dashed: false }

  let path = `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`
  if (edgeStyle.path === 'orthogonal') {
    // velog 글의 접근(직접 SVG path를 만든다)을 적용:
    // M(시작점) -> L(수평) -> L(수직) -> L(수평) 형태로 일관된 꺾은선을 만듭니다.
    // 코너는 Q로 살짝 라운딩해서 “뭉개짐/찌그러짐”을 줄입니다.
    const pts = orthogonalPoints(sourceX, sourceY, targetX, targetY)
    path = roundOrthogonalPath(pts, 10)
  } else if (edgeStyle.path === 'bezier') {
    ;[path] = getBezierPath({ sourceX, sourceY, targetX, targetY })
  }

  const mergedStyle: React.CSSProperties = {
    ...style,
    strokeWidth: edgeStyle.width,
    strokeDasharray: edgeStyle.dashed ? '6 6' : undefined,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  }

  return <BaseEdge id={id} path={path} style={mergedStyle} />
}

