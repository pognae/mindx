import type { TreeState } from './types'
import type { MapLayoutStyle } from './types'

export const H_GAP = 260
export const V_GAP = 72

function isCollapsed(state: TreeState, parentId: string): boolean {
  return Boolean(state.collapsed?.includes(parentId))
}

type Pos = { x: number; y: number }

function walkVisibleChildren(state: TreeState, id: string): string[] {
  const node = state.byId[id]
  if (!node) return []
  if (isCollapsed(state, id)) return []
  return node.children
}

function computeLogicRight(state: TreeState, getChildren: (id: string) => string[]): Map<string, Pos> {
  const pos = new Map<string, Pos>()
  let leafRow = 0

  function dfs(id: string, depth: number): void {
    const node = state.byId[id]
    if (!node) return
    const children = getChildren(id)
    if (children.length === 0) {
      pos.set(id, { x: depth * H_GAP, y: leafRow * V_GAP })
      leafRow += 1
      return
    }
    for (const cid of children) dfs(cid, depth + 1)
    const ys = children.map((cid) => pos.get(cid)!.y)
    const y = (Math.min(...ys) + Math.max(...ys)) / 2
    pos.set(id, { x: depth * H_GAP, y })
  }

  dfs(state.rootId, 0)
  return pos
}

function computeLogicDown(state: TreeState, getChildren: (id: string) => string[]): Map<string, Pos> {
  const base = computeLogicRight(state, getChildren)
  const out = new Map<string, Pos>()
  for (const [id, p] of base) out.set(id, { x: p.y, y: p.x })
  return out
}

function computeLogicBothSides(state: TreeState, getChildren: (id: string) => string[]): Map<string, Pos> {
  // root의 1-depth 자식을 좌/우로 번갈아 배치하고, 하위는 부모의 side를 그대로 이어감
  const sideById = new Map<string, -1 | 1>()
  sideById.set(state.rootId, 1)
  const rootKids = getChildren(state.rootId)
  for (let i = 0; i < rootKids.length; i += 1) sideById.set(rootKids[i], i % 2 === 0 ? 1 : -1)

  const pos = new Map<string, Pos>()
  let leafRow = 0

  function dfs(id: string, depth: number): void {
    const node = state.byId[id]
    if (!node) return
    const children = getChildren(id)
    const side = sideById.get(id) ?? 1

    // 자식 side 상속 (root 아래는 이미 지정)
    for (const cid of children) {
      if (!sideById.has(cid)) sideById.set(cid, side)
    }

    if (children.length === 0) {
      pos.set(id, { x: side * depth * H_GAP, y: leafRow * V_GAP })
      leafRow += 1
      return
    }
    for (const cid of children) dfs(cid, depth + 1)
    const ys = children.map((cid) => pos.get(cid)!.y)
    const y = (Math.min(...ys) + Math.max(...ys)) / 2
    pos.set(id, { x: side * depth * H_GAP, y })
  }

  dfs(state.rootId, 0)
  // root는 중심에 고정
  const rootY = pos.get(state.rootId)?.y ?? 0
  pos.set(state.rootId, { x: 0, y: rootY })
  return pos
}

function computeRadial(state: TreeState, getChildren: (id: string) => string[]): Map<string, Pos> {
  // leaf 순서를 각도로 사용. 내부 노드는 자식 각도의 평균.
  const pos = new Map<string, Pos>()
  const angleById = new Map<string, number>()
  let leafIndex = 0

  function dfsAngle(id: string): void {
    const node = state.byId[id]
    if (!node) return
    const children = getChildren(id)
    if (children.length === 0) {
      const a = leafIndex
      leafIndex += 1
      angleById.set(id, a)
      return
    }
    for (const cid of children) dfsAngle(cid)
    const as = children.map((cid) => angleById.get(cid)!).filter((v) => typeof v === 'number')
    angleById.set(id, (Math.min(...as) + Math.max(...as)) / 2)
  }

  dfsAngle(state.rootId)
  const leafCount = Math.max(1, leafIndex)
  const toTheta = (a: number) => (a / leafCount) * Math.PI * 2
  const R_STEP = H_GAP * 0.62

  function dfsPos(id: string, depth: number): void {
    const node = state.byId[id]
    if (!node) return
    const theta = toTheta(angleById.get(id) ?? 0)
    const r = depth * R_STEP
    pos.set(id, { x: Math.cos(theta) * r, y: Math.sin(theta) * r })
    for (const cid of getChildren(id)) dfsPos(cid, depth + 1)
  }

  dfsPos(state.rootId, 0)
  pos.set(state.rootId, { x: 0, y: 0 })
  return pos
}

function computeAutoPositions(state: TreeState, style: MapLayoutStyle, visibleOnly: boolean): Map<string, Pos> {
  const getChildren = visibleOnly ? (id: string) => walkVisibleChildren(state, id) : (id: string) => state.byId[id]?.children ?? []
  if (style === 'logic-right') return computeLogicRight(state, getChildren)
  if (style === 'logic-down') return computeLogicDown(state, getChildren)
  if (style === 'radial') return computeRadial(state, getChildren)
  return computeLogicBothSides(state, getChildren)
}

/** 전체 트리 기준 좌표 (접힘 무시). 자동 정렬에 사용 */
export function computePositionsFull(state: TreeState): Map<string, { x: number; y: number }> {
  const style: MapLayoutStyle = state.layoutStyle ?? 'logic-right'
  return computeAutoPositions(state, style, false)
}

/** 접힌 가지는 건너뛰는 DFS로 보이는 노드만 배치 */
export function computePositionsVisible(state: TreeState): Map<string, { x: number; y: number }> {
  const style: MapLayoutStyle = state.layoutStyle ?? 'logic-right'
  return computeAutoPositions(state, style, true)
}

export function getVisibleNodeIds(state: TreeState): Set<string> {
  const out = new Set<string>()
  function walk(id: string): void {
    out.add(id)
    if (isCollapsed(state, id)) return
    for (const cid of state.byId[id]?.children ?? []) {
      walk(cid)
    }
  }
  walk(state.rootId)
  return out
}

/** 표시용 좌표: 저장된 positions 우선, 없으면 보이는 트리 자동 배치 */
export function getEffectivePositions(state: TreeState): Map<string, { x: number; y: number }> {
  const auto = computePositionsVisible(state)
  const out = new Map<string, { x: number; y: number }>()
  const visible = getVisibleNodeIds(state)
  for (const id of visible) {
    const saved = state.positions?.[id]
    out.set(id, saved ? { ...saved } : { ...auto.get(id)! })
  }
  return out
}
