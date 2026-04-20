import { computePositionsFull, computePositionsVisible, getVisibleNodeIds, H_GAP, V_GAP } from './layout'
import type { EdgeStyle, MapLayoutStyle, MindMapTheme, TreeNode, TreeState } from './types'

function newId(): string {
  return crypto.randomUUID()
}

function pickNonOverlappingPosition(
  state: TreeState,
  desired: { x: number; y: number },
  opts?: { xTolerance?: number; maxSteps?: number },
): { x: number; y: number } {
  const autoVisible = computePositionsVisible(state)
  const xTol = opts?.xTolerance ?? H_GAP * 0.45
  const maxSteps = opts?.maxSteps ?? 200

  const candidates: Array<{ x: number; y: number }> = []
  for (const id of Object.keys(state.byId)) {
    const p = state.positions?.[id] ?? autoVisible.get(id)
    if (!p) continue
    if (Math.abs(p.x - desired.x) > xTol) continue
    candidates.push(p)
  }

  const COLLISION_Y = V_GAP * 0.6
  const collides = (y: number) => candidates.some((p) => Math.abs(p.y - y) < COLLISION_Y)

  // 충돌이 없으면 "그대로" (드래그로 만들어진 y를 존중해서 위/아래로 튀지 않게)
  if (!collides(desired.y)) return desired

  // 충돌이 있으면 아래로만 밀어냄 (ceil 사용)
  let row = Math.ceil(desired.y / V_GAP)
  for (let i = 0; i < maxSteps; i += 1) {
    const y = row * V_GAP
    if (!collides(y)) return { x: desired.x, y }
    row += 1
  }

  return desired
}

function fillMissingPositions(state: TreeState, layout: Map<string, { x: number; y: number }>): TreeState {
  const positions = { ...(state.positions ?? {}) }
  for (const [id, p] of layout) {
    if (positions[id] == null) {
      positions[id] = { ...p }
    }
  }
  return { ...state, positions }
}

export function createInitialState(): TreeState {
  const rootId = newId()
  const root: TreeNode = {
    id: rootId,
    text: '중심 주제',
    children: [],
    todo: false,
  }
  const base: TreeState = {
    rootId,
    byId: { [rootId]: root },
    collapsed: [],
    theme: 'carbon',
    edgeStyle: { path: 'straight', width: 2, dashed: false },
    layoutStyle: 'logic-right',
  }
  const layout = computePositionsFull(base)
  return fillMissingPositions(base, layout)
}

export function toggleCollapsed(state: TreeState, nodeId: string): TreeState {
  const node = state.byId[nodeId]
  if (!node || node.children.length === 0) return state
  const collapsed = new Set(state.collapsed ?? [])
  if (collapsed.has(nodeId)) collapsed.delete(nodeId)
  else collapsed.add(nodeId)
  return { ...state, collapsed: [...collapsed] }
}

/** 전체 트리 기준으로 좌표를 다시 잡고 positions를 덮어씁니다. */
export function applyAutoLayout(state: TreeState): TreeState {
  const layout = computePositionsFull(state)
  const positions: Record<string, { x: number; y: number }> = {}
  for (const [id, p] of layout) {
    positions[id] = { ...p }
  }
  return { ...state, positions }
}

export function setLayoutStyle(state: TreeState, layoutStyle: MapLayoutStyle): TreeState {
  if (state.layoutStyle === layoutStyle) return state
  return { ...state, layoutStyle }
}

function placeNewNodeForCurrentLayout(next: TreeState, desired: { x: number; y: number }, newNodeId: string): { x: number; y: number } {
  const layout = computePositionsFull(next)
  const byStyle = layout.get(newNodeId)
  const base = byStyle ?? desired
  return pickNonOverlappingPosition(next, base)
}

export function addChild(state: TreeState, parentId: string, text = '새 주제'): TreeState {
  const parent = state.byId[parentId]
  if (!parent) return state
  const id = newId()
  const node: TreeNode = { id, text, children: [] }

  // 기존(사용자 드래그) 좌표를 최대한 존중하면서, 새 노드는 부모 기준으로 깔끔하게 배치
  const autoVisible = computePositionsVisible(state)
  // positions가 없는 노드도 현재 화면 위치를 고정해서, 새 노드 추가 시 기존 노드가 미세하게 튀는 현상 방지
  const frozenPositions = { ...(state.positions ?? {}) }
  for (const vid of getVisibleNodeIds(state)) {
    if (frozenPositions[vid] == null) {
      const p = autoVisible.get(vid)
      if (p) frozenPositions[vid] = { ...p }
    }
  }
  const parentPos = state.positions?.[parentId] ?? autoVisible.get(parentId) ?? { x: 0, y: 0 }
  const childYs = parent.children
    .map((cid) => state.positions?.[cid]?.y ?? autoVisible.get(cid)?.y)
    .filter((y): y is number => typeof y === 'number')
  const y = (childYs.length ? Math.max(...childYs) + V_GAP : parentPos.y) + 2
  const x = parentPos.x + H_GAP
  const desired = { x, y }

  let next: TreeState = {
    ...state,
    byId: {
      ...state.byId,
      [id]: node,
      [parentId]: { ...parent, children: [...parent.children, id] },
    },
    positions: {
      ...frozenPositions,
      [id]: desired,
    },
  }
  // 새 노드는 현재 맵 스타일 기준으로 배치되도록 자동 레이아웃 결과를 우선 사용
  next = {
    ...next,
    positions: {
      ...(next.positions ?? {}),
      [id]: placeNewNodeForCurrentLayout(next, desired, id),
    },
  }
  const layout = computePositionsFull(next)
  next = fillMissingPositions(next, layout)
  return next
}

export function addSibling(state: TreeState, nodeId: string, text = '새 주제'): TreeState {
  if (nodeId === state.rootId) return addChild(state, state.rootId, text)
  const parentEntry = Object.values(state.byId).find((n) => n.children.includes(nodeId))
  if (!parentEntry) return state
  const id = newId()
  const node: TreeNode = { id, text, children: [] }

  const autoVisible = computePositionsVisible(state)
  const frozenPositions = { ...(state.positions ?? {}) }
  for (const vid of getVisibleNodeIds(state)) {
    if (frozenPositions[vid] == null) {
      const p = autoVisible.get(vid)
      if (p) frozenPositions[vid] = { ...p }
    }
  }
  const basePos = state.positions?.[nodeId] ?? autoVisible.get(nodeId) ?? { x: 0, y: 0 }
  const x = basePos.x
  const y = basePos.y + V_GAP + 2
  const desired = { x, y }

  let next: TreeState = {
    ...state,
    byId: {
      ...state.byId,
      [id]: node,
      [parentEntry.id]: {
        ...parentEntry,
        children: [
          ...parentEntry.children.slice(0, parentEntry.children.indexOf(nodeId) + 1),
          id,
          ...parentEntry.children.slice(parentEntry.children.indexOf(nodeId) + 1),
        ],
      },
    },
    positions: {
      ...frozenPositions,
      [id]: desired,
    },
  }
  next = {
    ...next,
    positions: {
      ...(next.positions ?? {}),
      [id]: placeNewNodeForCurrentLayout(next, desired, id),
    },
  }
  const layout = computePositionsFull(next)
  next = fillMissingPositions(next, layout)
  return next
}

function collectSubtreeIds(byId: Record<string, TreeNode>, id: string, acc: Set<string>): void {
  acc.add(id)
  for (const cid of byId[id]?.children ?? []) {
    collectSubtreeIds(byId, cid, acc)
  }
}

/** 드래그 시 함께 움직일 전체 하위(루트 포함) id */
export function listSubtreeIds(byId: Record<string, TreeNode>, rootId: string): string[] {
  const acc: string[] = []
  function walk(id: string): void {
    acc.push(id)
    for (const cid of byId[id]?.children ?? []) walk(cid)
  }
  walk(rootId)
  return acc
}

/** 루트는 삭제하지 않습니다. 해당 노드와 하위 전체를 제거합니다. */
export function deleteSubtree(state: TreeState, nodeId: string): TreeState {
  if (nodeId === state.rootId) return state
  const toRemove = new Set<string>()
  collectSubtreeIds(state.byId, nodeId, toRemove)
  const byId: Record<string, TreeNode> = {}
  for (const [id, n] of Object.entries(state.byId)) {
    if (toRemove.has(id)) continue
    byId[id] = {
      ...n,
      children: n.children.filter((c) => !toRemove.has(c)),
    }
  }
  const positions = { ...(state.positions ?? {}) }
  for (const id of toRemove) {
    delete positions[id]
  }
  const collapsed = (state.collapsed ?? []).filter((id) => !toRemove.has(id))
  return { ...state, byId, positions, collapsed }
}

export function setNodeText(state: TreeState, id: string, text: string): TreeState {
  const n = state.byId[id]
  if (!n) return state
  return {
    ...state,
    byId: { ...state.byId, [id]: { ...n, text } },
  }
}

export function toggleNodeTodo(state: TreeState, id: string): TreeState {
  const n = state.byId[id]
  if (!n) return state
  return {
    ...state,
    // todo 모드를 껐다 켜도 완료(done) 상태는 유지합니다.
    byId: { ...state.byId, [id]: { ...n, todo: !Boolean(n.todo) } },
  }
}

export function toggleNodeDone(state: TreeState, id: string): TreeState {
  const n = state.byId[id]
  if (!n) return state
  if (!n.todo) return state
  return {
    ...state,
    byId: { ...state.byId, [id]: { ...n, done: !Boolean(n.done) } },
  }
}

export function setNodeDates(state: TreeState, id: string, dates: { startDate?: string; endDate?: string }): TreeState {
  const n = state.byId[id]
  if (!n) return state
  return {
    ...state,
    byId: {
      ...state.byId,
      [id]: {
        ...n,
        startDate: dates.startDate ?? undefined,
        endDate: dates.endDate ?? undefined,
      },
    },
  }
}

export function setNodePriority(state: TreeState, id: string, priority?: number): TreeState {
  const n = state.byId[id]
  if (!n) return state
  const p = typeof priority === 'number' && priority >= 1 && priority <= 10 ? priority : undefined
  return {
    ...state,
    byId: {
      ...state.byId,
      [id]: {
        ...n,
        priority: p,
      },
    },
  }
}

export function setNodeColor(state: TreeState, id: string, color?: string): TreeState {
  const n = state.byId[id]
  if (!n) return state
  const c = typeof color === 'string' && color.trim() ? color.trim() : undefined
  return {
    ...state,
    byId: {
      ...state.byId,
      [id]: {
        ...n,
        color: c,
      },
    },
  }
}

export function setNodeTextColor(state: TreeState, id: string, textColor?: string): TreeState {
  const n = state.byId[id]
  if (!n) return state
  const c = typeof textColor === 'string' && textColor.trim() ? textColor.trim() : undefined
  return {
    ...state,
    byId: {
      ...state.byId,
      [id]: {
        ...n,
        textColor: c,
      },
    },
  }
}

export function setTheme(state: TreeState, theme: MindMapTheme): TreeState {
  return { ...state, theme }
}

export function setEdgeStyle(state: TreeState, edgeStyle: EdgeStyle): TreeState {
  return { ...state, edgeStyle }
}

/** v1 등 불완전한 JSON을 현재 스키마로 맞춥니다. */
export function normalizeTreeState(raw: unknown): TreeState | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const rootId = o.rootId
  const byId = o.byId
  if (typeof rootId !== 'string' || !byId || typeof byId !== 'object') return null
  const byRaw = byId as Record<string, unknown>
  if (!byRaw[rootId]) return null

  const isYmd = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  const by: Record<string, TreeNode> = {}
  for (const [id, v] of Object.entries(byRaw)) {
    if (!v || typeof v !== 'object') continue
    const n = v as Record<string, unknown>
    const text = typeof n.text === 'string' ? n.text : id
    const children = Array.isArray(n.children) ? (n.children as unknown[]).filter((c): c is string => typeof c === 'string') : []
    by[id] = {
      id,
      text,
      children,
      todo: typeof n.todo === 'boolean' ? n.todo : undefined,
      done: typeof n.done === 'boolean' ? n.done : undefined,
      priority: typeof n.priority === 'number' && n.priority >= 1 && n.priority <= 10 ? n.priority : undefined,
      color: typeof n.color === 'string' ? n.color : undefined,
      textColor: typeof n.textColor === 'string' ? n.textColor : undefined,
      startDate: isYmd(n.startDate) ? n.startDate : undefined,
      endDate: isYmd(n.endDate) ? n.endDate : undefined,
    }
  }

  const positions =
    o.positions && typeof o.positions === 'object'
      ? (o.positions as Record<string, { x: number; y: number }>)
      : undefined
  const collapsed = Array.isArray(o.collapsed) ? (o.collapsed as string[]).filter((x) => typeof x === 'string') : []
  const theme =
    o.theme === 'carbon' || o.theme === 'paper' || o.theme === 'ocean' || o.theme === 'ember'
      ? o.theme
      : 'carbon'

  const edgeStyleRaw = o.edgeStyle as Partial<EdgeStyle> | undefined
  const edgeStyle: EdgeStyle = {
    path: edgeStyleRaw?.path === 'orthogonal' || edgeStyleRaw?.path === 'bezier' || edgeStyleRaw?.path === 'straight'
      ? edgeStyleRaw.path
      : 'straight',
    width: edgeStyleRaw?.width === 1 || edgeStyleRaw?.width === 2 || edgeStyleRaw?.width === 3 || edgeStyleRaw?.width === 4 ? edgeStyleRaw.width : 2,
    dashed: typeof edgeStyleRaw?.dashed === 'boolean' ? edgeStyleRaw.dashed : false,
  }

  let state: TreeState = {
    rootId,
    byId: by,
    collapsed,
    theme,
    positions: positions ?? undefined,
    edgeStyle,
  }
  if (!state.positions || Object.keys(state.positions).length === 0) {
    state = applyAutoLayout(state)
  } else {
    state = fillMissingPositions(state, computePositionsFull(state))
  }
  return state
}
