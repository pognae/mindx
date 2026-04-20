import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type NodeTypes,
  type OnSelectionChangeParams,
  type ReactFlowInstance,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { downloadText, toMarkdown, toOpml, toPlainIndented } from './exportFormats'
import { getEffectivePositions, getVisibleNodeIds } from './layout'
import { MindMapEdge } from './MindMapEdge'
import { MindMapNode } from './MindMapNode'
import type { MindFlowNode } from './MindMapNode'
import {
  LEGACY_STORAGE_KEY,
  STORAGE_KEY,
  type EdgePathStyle,
  type EdgeStyle,
  type MapLayoutStyle,
  type MindMapTheme,
  type TreeState,
} from './types'
import {
  addChild,
  addSibling,
  applyAutoLayout,
  createInitialState,
  deleteSubtree,
  listSubtreeIds,
  normalizeTreeState,
  setEdgeStyle,
  setLayoutStyle,
  setNodeDates,
  setNodeColor,
  setNodeTextColor,
  setNodePriority,
  setNodeText,
  setTheme,
  toggleCollapsed,
  toggleNodeDone,
  toggleNodeTodo,
} from './treeOps'

const nodeTypes = { mind: MindMapNode } satisfies NodeTypes
const edgeTypes = { mind: MindMapEdge }

const AUTH_TOKEN_KEY = 'mindx-auth-token'

type DragSession = {
  rootId: string
  ids: Set<string>
  last: { x: number; y: number }
}

type ApiUser = { id: string; email: string }
type MapMeta = { id: string; title: string; createdAt: string; updatedAt: string }

async function apiFetch<T>(path: string, opts?: { token?: string; method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: opts?.method ?? (opts?.body != null ? 'POST' : 'GET'),
    headers: {
      'content-type': 'application/json',
      ...(opts?.token ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts?.body != null ? JSON.stringify(opts.body) : undefined,
  })
  const txt = await res.text()
  const data = txt ? (JSON.parse(txt) as unknown) : null
  if (!res.ok) {
    const msg = typeof (data as any)?.error === 'string' ? (data as any).error : `HTTP ${res.status}`
    throw new Error(msg)
  }
  return data as T
}

function loadState(): TreeState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = normalizeTreeState(JSON.parse(raw))
      if (parsed) return parsed
    }
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY)
    if (legacy) {
      const parsed = normalizeTreeState(JSON.parse(legacy))
      if (parsed) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed))
        return parsed
      }
    }
  } catch {
    /* ignore */
  }
  return createInitialState()
}

function treeToFlow(
  state: TreeState,
  onTextCommit: (id: string, text: string) => void,
  onToggleCollapse: (id: string) => void,
  onRequestSelect: (id: string) => void,
  onToggleTodo: (id: string) => void,
  onToggleDone: (id: string) => void,
  editingId: string | null,
  onEndEdit: () => void,
): { nodes: MindFlowNode[]; edges: Edge[] } {
  const visible = getVisibleNodeIds(state)
  const pos = getEffectivePositions(state)
  const collapsedParents = new Set(state.collapsed ?? [])

  const nodes: MindFlowNode[] = []
  for (const id of visible) {
    const n = state.byId[id]
    if (!n) continue
    const p = pos.get(id) ?? { x: 0, y: 0 }
    nodes.push({
      id: n.id,
      type: 'mind',
      position: { ...p },
      data: {
        text: n.text,
        isRoot: n.id === state.rootId,
        hasChildren: n.children.length > 0,
        branchCollapsed: collapsedParents.has(n.id),
        todo: n.todo,
        done: n.done,
        priority: n.priority,
        color: n.color,
        textColor: n.textColor,
        startDate: n.startDate,
        endDate: n.endDate,
        onTextCommit: (text: string) => onTextCommit(n.id, text),
        onToggleCollapse: () => onToggleCollapse(n.id),
        onToggleTodo: () => onToggleTodo(n.id),
        onToggleDone: () => onToggleDone(n.id),
        onRequestSelect: () => onRequestSelect(n.id),
        editing: editingId === n.id,
        onEndEdit,
      },
      // 루트는 드래그로 "맵 전체 이동(pan)"이 되도록, 노드 자체는 드래그 불가 처리
      draggable: n.id !== state.rootId,
      selectable: true,
    })
  }

  const edges: Edge[] = []
  const edgeStyle = state.edgeStyle ?? { path: 'straight' as EdgePathStyle, width: 2, dashed: false }
  for (const n of Object.values(state.byId)) {
    if (!visible.has(n.id)) continue
    if (collapsedParents.has(n.id)) continue
    for (const cid of n.children) {
      if (!visible.has(cid)) continue
      edges.push({
        id: `${n.id}-${cid}`,
        source: n.id,
        target: cid,
        type: 'mind',
        style: { stroke: 'var(--mm-edge)' },
        data: { edgeStyle },
      })
    }
  }
  return { nodes, edges }
}

export function MindMapApp() {
  const [tree, setTree] = useState<TreeState>(() => loadState())
  const treeRef = useRef(tree)
  treeRef.current = tree

  const historyRef = useRef<{ past: TreeState[]; future: TreeState[] }>({ past: [], future: [] })

  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [bulletOpen, setBulletOpen] = useState(false)
  const [ctxMenu, setCtxMenu] = useState<null | { x: number; y: number; nodeId: string }>(null)
  const [ctxMenuPos, setCtxMenuPos] = useState<null | { left: number; top: number }>(null)
  const ctxMenuRef = useRef<HTMLDivElement | null>(null)

  const [authToken, setAuthToken] = useState<string>(() => localStorage.getItem(AUTH_TOKEN_KEY) ?? '')
  const [authUser, setAuthUser] = useState<ApiUser | null>(null)
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authError, setAuthError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [cloudOpen, setCloudOpen] = useState(false)
  const [cloudError, setCloudError] = useState<string | null>(null)
  const [cloudMaps, setCloudMaps] = useState<MapMeta[]>([])
  const [ganttOpen, setGanttOpen] = useState(false)

  const rfInstanceRef = useRef<ReactFlowInstance<MindFlowNode, Edge> | null>(null)
  const dragSessionRef = useRef<DragSession | null>(null)

  const persist = useCallback((next: TreeState) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }, [])

  useEffect(() => {
    if (authToken) localStorage.setItem(AUTH_TOKEN_KEY, authToken)
    else localStorage.removeItem(AUTH_TOKEN_KEY)
  }, [authToken])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 2000)
    return () => window.clearTimeout(t)
  }, [notice])

  const commitTree = useCallback(
    (updater: (cur: TreeState) => TreeState) => {
      setTree((cur) => {
        const next = updater(cur)
        if (next === cur) return cur
        historyRef.current.past.push(cur)
        historyRef.current.future = []
        persist(next)
        return next
      })
    },
    [persist],
  )

  const syncSelectionForTree = useCallback((next: TreeState) => {
    setSelectedIds((ids) => ids.filter((id) => Boolean(next.byId[id])))
  }, [])

  const doUndo = useCallback(() => {
    const h = historyRef.current
    const prev = h.past.pop()
    if (!prev) return
    const cur = treeRef.current
    h.future.push(cur)
    setTree(prev)
    persist(prev)
    setEditingId(null)
    setCtxMenu(null)
    syncSelectionForTree(prev)
  }, [persist, syncSelectionForTree])

  const doRedo = useCallback(() => {
    const h = historyRef.current
    const next = h.future.pop()
    if (!next) return
    const cur = treeRef.current
    h.past.push(cur)
    setTree(next)
    persist(next)
    setEditingId(null)
    setCtxMenu(null)
    syncSelectionForTree(next)
  }, [persist, syncSelectionForTree])

  const setText = useCallback(
    (id: string, text: string) => {
      commitTree((t) => setNodeText(t, id, text))
    },
    [commitTree],
  )

  const onTextCommitRef = useRef(setText)
  onTextCommitRef.current = setText

  const onToggleCollapseRef = useRef<(id: string) => void>(() => {})
  onToggleCollapseRef.current = (id: string) => {
    commitTree((t) => toggleCollapsed(t, id))
  }

  const flow = useMemo(() => {
    return treeToFlow(
      tree,
      (id, text) => onTextCommitRef.current(id, text),
      (id) => onToggleCollapseRef.current(id),
      (id) => setSelectedIds([id]),
      (id) => {
        commitTree((t) => toggleNodeTodo(t, id))
      },
      (id) => {
        commitTree((t) => toggleNodeDone(t, id))
      },
      editingId,
      () => setEditingId(null),
    )
  }, [tree, editingId, commitTree])

  const [nodes, setNodes, onNodesChange] = useNodesState(flow.nodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(flow.edges)

  useEffect(() => {
    setNodes(flow.nodes)
    setEdges(flow.edges)
  }, [flow, setEdges, setNodes])

  const onNodeDragStart = useCallback(
    (_: React.MouseEvent | React.TouchEvent, node: MindFlowNode) => {
      const e = _ as React.MouseEvent
      const dragSubtree = typeof e.shiftKey === 'boolean' ? e.shiftKey : false
      dragSessionRef.current = {
        rootId: node.id,
        ids: new Set(dragSubtree ? listSubtreeIds(treeRef.current.byId, node.id) : [node.id]),
        last: { ...node.position },
      }
    },
    [],
  )

  const onNodeDrag = useCallback(
    (_: React.MouseEvent | React.TouchEvent, node: MindFlowNode) => {
      const s = dragSessionRef.current
      if (!s || node.id !== s.rootId) return
      const dx = node.position.x - s.last.x
      const dy = node.position.y - s.last.y
      s.last = { ...node.position }
      if (dx === 0 && dy === 0) return
      setNodes((nds) =>
        nds.map((n) => {
          if (n.id === s.rootId) return n
          if (!s.ids.has(n.id)) return n
          return {
            ...n,
            position: { x: n.position.x + dx, y: n.position.y + dy },
          }
        }),
      )
    },
    [setNodes],
  )

  const onNodeDragStop = useCallback(() => {
    dragSessionRef.current = null
    const inst = rfInstanceRef.current
    if (!inst) return
    commitTree((t) => {
      const positions = { ...(t.positions ?? {}) }
      for (const n of inst.getNodes()) {
        positions[n.id] = { x: n.position.x, y: n.position.y }
      }
      return { ...t, positions }
    })
  }, [commitTree])

  const doAddChild = useCallback(() => {
    const id = selectedIds[0] ?? treeRef.current.rootId
    commitTree((t) => addChild(t, id))
  }, [commitTree, selectedIds])

  const doAddSibling = useCallback(() => {
    const id = selectedIds[0] ?? treeRef.current.rootId
    commitTree((t) => addSibling(t, id))
  }, [commitTree, selectedIds])

  const doDelete = useCallback(() => {
    const id = selectedIds[0]
    if (!id || id === treeRef.current.rootId) return
    commitTree((t) => applyAutoLayout(deleteSubtree(t, id)))
    setSelectedIds([])
  }, [commitTree, selectedIds])

  const doNewMap = useCallback(() => {
    const next = createInitialState()
    commitTree(() => next)
    setSelectedIds([])
  }, [commitTree])

  const doAutoLayout = useCallback(() => {
    commitTree((t) => applyAutoLayout(t))
  }, [commitTree])

  const doRegister = useCallback(async () => {
    setAuthError(null)
    const email = authEmail.trim()
    const password = authPassword
    if (!email || !password) {
      setAuthError('이메일/비밀번호를 입력해 주세요.')
      return
    }
    try {
      const r = await apiFetch<{ token: string; user: ApiUser }>('/api/auth/register', { body: { email, password } })
      setAuthToken(r.token)
      setAuthUser(r.user)
      setAuthPassword('')
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : '회원가입 실패')
    }
  }, [authEmail, authPassword])

  const doLogin = useCallback(async () => {
    setAuthError(null)
    const email = authEmail.trim()
    const password = authPassword
    if (!email || !password) {
      setAuthError('이메일/비밀번호를 입력해 주세요.')
      return
    }
    try {
      const r = await apiFetch<{ token: string; user: ApiUser }>('/api/auth/login', { body: { email, password } })
      setAuthToken(r.token)
      setAuthUser(r.user)
      setAuthPassword('')
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : '로그인 실패')
    }
  }, [authEmail, authPassword])

  const doLogout = useCallback(() => {
    setAuthToken('')
    setAuthUser(null)
    setAuthError(null)
    setCloudOpen(false)
  }, [])

  const refreshCloudList = useCallback(async () => {
    setCloudError(null)
    if (!authToken) return
    try {
      const r = await apiFetch<{ maps: MapMeta[] }>('/api/maps', { token: authToken })
      setCloudMaps(r.maps)
    } catch (e) {
      setCloudError(e instanceof Error ? e.message : '목록 불러오기 실패')
    }
  }, [authToken])

  const openCloud = useCallback(async () => {
    if (!authToken) return
    setCloudOpen(true)
    await refreshCloudList()
  }, [authToken, refreshCloudList])

  const saveCloudNew = useCallback(async () => {
    setCloudError(null)
    if (!authToken) return
    const title = window.prompt('맵 이름', '새 맵') ?? ''
    if (title == null) return
    try {
      await apiFetch<{ id: string }>('/api/maps', { token: authToken, body: { title: title.trim() || '새 맵', data: treeRef.current } })
      await refreshCloudList()
      setNotice('DB에 저장했습니다.')
    } catch (e) {
      setCloudError(e instanceof Error ? e.message : '저장 실패')
    }
  }, [authToken, refreshCloudList])

  const loadCloud = useCallback(
    async (id: string) => {
      setCloudError(null)
      if (!authToken) return
      try {
        const r = await apiFetch<{ id: string; title: string; data: TreeState }>('/api/maps/' + encodeURIComponent(id), {
          token: authToken,
        })
        commitTree(() => r.data)
        setSelectedIds([])
        setEditingId(null)
        setCtxMenu(null)
        setCloudOpen(false)
      } catch (e) {
        setCloudError(e instanceof Error ? e.message : '불러오기 실패')
      }
    },
    [authToken, commitTree],
  )

  const exportJson = useCallback(() => {
    downloadText('mindx-map.json', JSON.stringify(tree, null, 2), 'application/json')
  }, [tree])

  const exportMd = useCallback(() => {
    downloadText('mindx-map.md', toMarkdown(tree), 'text/markdown;charset=utf-8')
  }, [tree])

  const exportTxt = useCallback(() => {
    downloadText('mindx-map.txt', toPlainIndented(tree), 'text/plain;charset=utf-8')
  }, [tree])

  const openBullet = useCallback(() => {
    setBulletOpen(true)
  }, [])

  const openGantt = useCallback(() => {
    setGanttOpen(true)
  }, [])

  const bulletText = useMemo(() => {
    return toPlainIndented(tree)
  }, [tree])

  const ganttRows = useMemo(() => {
    const rows: Array<{ id: string; label: string; start: string; end: string; depth: number }> = []
    function walk(id: string, depth: number) {
      const n = tree.byId[id]
      if (!n) return
      const s = n.startDate?.trim() ?? ''
      const e = n.endDate?.trim() ?? ''
      rows.push({
        id,
        depth,
        label: `${'  '.repeat(Math.min(6, depth))}${n.text || '(빈 제목)'}`,
        start: s,
        end: e,
      })
      for (const cid of n.children) walk(cid, depth + 1)
    }
    walk(tree.rootId, 0)
    return rows
  }, [tree])

  const ganttRange = useMemo(() => {
    const parse = (d: string) => {
      // YYYY-MM-DD를 로컬 타임존 영향 없이 날짜로 취급
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d)
      if (!m) return null
      const y = Number(m[1])
      const mo = Number(m[2]) - 1
      const da = Number(m[3])
      const t = Date.UTC(y, mo, da)
      return Number.isFinite(t) ? t : null
    }
    let min: number | null = null
    let max: number | null = null
    for (const r of ganttRows) {
      const s = parse(r.start)
      const e = parse(r.end)
      if (s == null || e == null) continue
      const a = Math.min(s, e)
      const b = Math.max(s, e)
      min = min == null ? a : Math.min(min, a)
      max = max == null ? b : Math.max(max, b)
    }
    if (min == null || max == null) {
      // 날짜가 하나도 없더라도 "전체 노드"를 볼 수 있게 기본 범위를 설정
      const now = new Date()
      const y = now.getUTCFullYear()
      const m = now.getUTCMonth()
      const d = now.getUTCDate()
      const base = Date.UTC(y, m, d)
      const dayMs = 24 * 60 * 60 * 1000
      const days = 14
      return { min: base, max: base + (days - 1) * dayMs, days, dayMs }
    }
    const dayMs = 24 * 60 * 60 * 1000
    const days = Math.max(1, Math.round((max - min) / dayMs) + 1)
    return { min, max, days, dayMs }
  }, [ganttRows])

  const copyBullet = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(bulletText)
    } catch {
      // ignore (권한/HTTP 등으로 실패할 수 있음)
    }
  }, [bulletText])

  const exportOpml = useCallback(() => {
    downloadText('mindx-map.opml', toOpml(tree), 'application/xml;charset=utf-8')
  }, [tree])

  const importJson = useCallback(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/json,.json'
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) return
      file.text().then((txt) => {
        try {
          const parsed = normalizeTreeState(JSON.parse(txt))
          if (!parsed) return
          commitTree(() => parsed)
        } catch {
          /* ignore */
        }
      })
    }
    input.click()
  }, [commitTree])

  const onThemeChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const theme = e.target.value as MindMapTheme
      commitTree((t) => setTheme(t, theme))
    },
    [commitTree],
  )

  const onEdgePathChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const path = e.target.value as EdgePathStyle
      commitTree((t) => {
        const cur = t.edgeStyle ?? { path: 'straight' as EdgePathStyle, width: 2 as const, dashed: false }
        return setEdgeStyle(t, { ...cur, path })
      })
    },
    [commitTree],
  )

  const onEdgeWidthChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const width = Number(e.target.value) as EdgeStyle['width']
      if (width !== 1 && width !== 2 && width !== 3 && width !== 4) return
      commitTree((t) => {
        const cur = t.edgeStyle ?? { path: 'straight' as EdgePathStyle, width: 2 as const, dashed: false }
        return setEdgeStyle(t, { ...cur, width })
      })
    },
    [commitTree],
  )

  const onEdgeDashedChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const dashed = e.target.checked
      commitTree((t) => {
        const cur = t.edgeStyle ?? { path: 'straight' as EdgePathStyle, width: 2 as const, dashed: false }
        return setEdgeStyle(t, { ...cur, dashed })
      })
    },
    [commitTree],
  )

  const onSelectionChange = useCallback((p: OnSelectionChangeParams) => {
    setSelectedIds(p.nodes.map((n) => n.id))
  }, [])

  useEffect(() => {
    if (!ctxMenu) return
    setCtxMenuPos({ left: ctxMenu.x, top: ctxMenu.y })
    // 메뉴가 렌더된 뒤 실제 크기를 기준으로 화면 안으로 위치 보정
    const t = requestAnimationFrame(() => {
      const el = ctxMenuRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const pad = 10
      const vw = window.innerWidth
      const vh = window.innerHeight

      let left = ctxMenu.x
      let top = ctxMenu.y

      // 우측/하단으로 벗어나면 반대 방향으로 플립
      if (left + rect.width + pad > vw) left = Math.max(pad, ctxMenu.x - rect.width)
      if (top + rect.height + pad > vh) top = Math.max(pad, ctxMenu.y - rect.height)

      // 그래도 벗어나면 clamp
      left = Math.min(Math.max(pad, left), vw - rect.width - pad)
      top = Math.min(Math.max(pad, top), vh - rect.height - pad)

      setCtxMenuPos({ left, top })
    })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxMenu(null)
    }
    const onMouseDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null
      if (t?.closest?.('.mm-ctx')) return
      setCtxMenu(null)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onMouseDown)
    return () => {
      cancelAnimationFrame(t)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onMouseDown)
    }
  }, [ctxMenu])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) return
      const mod = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (mod && k === 'z') {
        e.preventDefault()
        if (e.shiftKey) doRedo()
        else doUndo()
      } else if (mod && k === 'y') {
        e.preventDefault()
        doRedo()
      } else if (e.key === 'Tab') {
        e.preventDefault()
        doAddChild()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        doAddSibling()
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        doDelete()
      } else if (
        e.key === 'F2' ||
        // 일부 환경(특히 mac/브라우저 조합)에서 key 대신 code/keyCode로만 들어오는 케이스 대응
        e.code === 'F2' ||
        (e as unknown as { keyCode?: number }).keyCode === 113
      ) {
        const id = selectedIds[0]
        if (!id) return
        e.preventDefault()
        setEditingId(id)
      } else if (e.key === 'Escape') {
        if (!editingId) return
        e.preventDefault()
        setEditingId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [doAddChild, doAddSibling, doDelete, doRedo, doUndo, editingId, selectedIds])

  const theme = tree.theme ?? 'carbon'
  const edgeStyle = tree.edgeStyle ?? { path: 'straight' as EdgePathStyle, width: 2 as const, dashed: false }
  const layoutStyle = tree.layoutStyle ?? ('logic-right' as MapLayoutStyle)

  return (
    <div className="mm-app" data-theme={theme}>
      <header className="mm-toolbar">
        <span className="mm-brand">Mindx</span>
        <span className="mm-hint">
          Tab: 하위 · Enter: 형제 · Del: 삭제 · Ctrl/Cmd+Z: 실행취소 · Ctrl/Cmd+Shift+Z 또는 Ctrl/Cmd+Y: 다시실행 · 노드
          드래그로 가지 이동
        </span>
        <div className="mm-auth">
          {authToken ? (
            <>
              <span className="mm-auth__who">{authUser?.email ?? '로그인됨'}</span>
              <button type="button" onClick={openCloud}>
                DB 불러오기
              </button>
              <button type="button" onClick={saveCloudNew}>
                DB 저장
              </button>
              <button type="button" className="mm-btn--ghost" onClick={doLogout}>
                로그아웃
              </button>
            </>
          ) : (
            <>
              <input
                className="mm-auth__input"
                placeholder="email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
              />
              <input
                className="mm-auth__input"
                placeholder="password"
                type="password"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
              />
              <button type="button" onClick={doLogin}>
                로그인
              </button>
              <button type="button" onClick={doRegister}>
                가입
              </button>
              <button type="button" disabled title="로그인 후 사용 가능합니다.">
                DB 불러오기
              </button>
              <button type="button" disabled title="로그인 후 사용 가능합니다.">
                DB 저장
              </button>
            </>
          )}
        </div>
        <label className="mm-theme">
          테마
          <select value={theme} onChange={onThemeChange}>
            <option value="carbon">카본</option>
            <option value="paper">페이퍼</option>
            <option value="ocean">오션</option>
            <option value="ember">엠버</option>
          </select>
        </label>
        <label className="mm-theme">
          맵 스타일
          <select
            value={layoutStyle}
            onChange={(e) => {
              const v = e.target.value as MapLayoutStyle
              commitTree((t) => applyAutoLayout(setLayoutStyle(t, v)))
            }}
          >
            <option value="logic">로직</option>
            <option value="radial">방사형</option>
            <option value="logic-right">오른쪽 논리</option>
            <option value="logic-down">아래쪽 논리</option>
          </select>
        </label>
        <label className="mm-theme">
          선
          <select value={edgeStyle.path} onChange={onEdgePathChange}>
            <option value="straight">직선</option>
            <option value="bezier">곡선</option>
            <option value="orthogonal">꺾은선</option>
          </select>
        </label>
        <label className="mm-theme">
          굵기
          <select value={edgeStyle.width} onChange={onEdgeWidthChange}>
            <option value={1}>1</option>
            <option value={2}>2</option>
            <option value={3}>3</option>
            <option value={4}>4</option>
          </select>
        </label>
        <label className="mm-theme">
          점선
          <input type="checkbox" checked={edgeStyle.dashed} onChange={onEdgeDashedChange} />
        </label>
        <div className="mm-toolbar__actions">
          <button type="button" onClick={doAddChild}>
            하위 주제
          </button>
          <button type="button" onClick={doAddSibling}>
            형제 주제
          </button>
          <button type="button" onClick={doDelete} disabled={!selectedIds[0] || selectedIds[0] === tree.rootId}>
            삭제
          </button>
          <button type="button" onClick={doAutoLayout}>
            자동 정렬
          </button>
          <span className="mm-divider" />
          <button type="button" onClick={exportJson}>
            JSON
          </button>
          <button type="button" onClick={exportMd}>
            Markdown
          </button>
          <button type="button" onClick={exportTxt}>
            텍스트
          </button>
          <button type="button" onClick={openBullet}>
            Bullet
          </button>
          <button type="button" onClick={openGantt}>
            Gantt
          </button>
          <button type="button" onClick={exportOpml}>
            OPML
          </button>
          <button type="button" onClick={importJson}>
            JSON 가져오기
          </button>
          <button type="button" className="mm-btn--ghost" onClick={doNewMap}>
            새 맵
          </button>
        </div>
      </header>
      {notice ? <div className="mm-auth__notice">{notice}</div> : null}
      {authError ? <div className="mm-auth__error">{authError}</div> : null}
      <div className="mm-flow-wrap">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onSelectionChange={onSelectionChange}
          onNodeClick={(_, node) => {
            setSelectedIds([node.id])
            setCtxMenu(null)
          }}
          onNodeDoubleClick={(_, node) => {
            setSelectedIds([node.id])
            setEditingId(node.id)
          }}
          onPaneClick={() => {
            setSelectedIds([])
            setEditingId(null)
            setCtxMenu(null)
          }}
          onNodeContextMenu={(e, node) => {
            e.preventDefault()
            setSelectedIds([node.id])
            setCtxMenu({ x: e.clientX, y: e.clientY, nodeId: node.id })
          }}
          onInit={(inst) => {
            rfInstanceRef.current = inst
          }}
          onNodeDragStart={onNodeDragStart}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={onNodeDragStop}
          fitView
          minZoom={0.15}
          maxZoom={1.8}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--mm-dot)" />
          <Controls showInteractive={false} />
          <MiniMap
            className="mm-minimap"
            maskColor="var(--mm-minimap-mask)"
            nodeColor={() => 'var(--mm-minimap-node)'}
          />
        </ReactFlow>
      </div>

      {bulletOpen && (
        <div
          className="mm-modal"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setBulletOpen(false)
          }}
        >
          <div className="mm-modal__panel">
            <div className="mm-modal__header">
              <strong>Bullet 변환</strong>
              <div className="mm-modal__actions">
                <button type="button" onClick={copyBullet}>
                  복사
                </button>
                <button type="button" onClick={() => setBulletOpen(false)}>
                  닫기
                </button>
              </div>
            </div>
            <textarea className="mm-modal__textarea" readOnly value={bulletText} />
          </div>
        </div>
      )}

      {ganttOpen && (
        <div
          className="mm-modal"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setGanttOpen(false)
          }}
        >
          <div className="mm-modal__panel">
            <div className="mm-modal__header">
              <strong>간트 차트</strong>
              <div className="mm-modal__actions">
                <button type="button" onClick={() => setGanttOpen(false)}>
                  닫기
                </button>
              </div>
            </div>

            <div className="mm-gantt">
              {!ganttRange ? (
                <div className="mm-gantt__empty">날짜 형식은 YYYY-MM-DD 이어야 합니다.</div>
              ) : (
                <>
                  <div className="mm-gantt__range">
                    범위: {new Date(ganttRange.min).toISOString().slice(0, 10)} ~{' '}
                    {new Date(ganttRange.max).toISOString().slice(0, 10)} ({ganttRange.days}일)
                  </div>
                  <div className="mm-gantt__list">
                    {ganttRows.map((r) => {
                      const parse = (d: string) => {
                        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d)
                        if (!m) return null
                        return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
                      }
                      const s = r.start ? parse(r.start) : null
                      const e = r.end ? parse(r.end) : null
                      const ok = s != null && e != null
                      const a = ok ? Math.min(s!, e!) : null
                      const b = ok ? Math.max(s!, e!) : null
                      const left = ok ? (((a! - ganttRange.min) / (ganttRange.days * ganttRange.dayMs)) * 100) : 0
                      const width = ok
                        ? ((Math.max(1, Math.round((b! - a!) / ganttRange.dayMs) + 1) / ganttRange.days) * 100)
                        : 0
                      return (
                        <div key={r.id} className="mm-gantt__row" title={r.start || r.end ? `${r.start || '—'} ~ ${r.end || '—'}` : '날짜 미설정'}>
                          <div className="mm-gantt__label">{r.label}</div>
                          <div className="mm-gantt__track">
                            {ok ? <div className="mm-gantt__bar" style={{ left: `${left}%`, width: `${width}%` }} /> : null}
                          </div>
                          <div className="mm-gantt__dates">
                            <input
                              className="mm-gantt__dateInput"
                              type="date"
                              value={r.start}
                              onChange={(e) => {
                                const v = e.target.value || ''
                                commitTree((t) => {
                                  const cur = t.byId[r.id]
                                  return setNodeDates(t, r.id, { startDate: v || undefined, endDate: cur?.endDate })
                                })
                              }}
                            />
                            <span className="mm-gantt__sep">~</span>
                            <input
                              className="mm-gantt__dateInput"
                              type="date"
                              value={r.end}
                              onChange={(e) => {
                                const v = e.target.value || ''
                                commitTree((t) => {
                                  const cur = t.byId[r.id]
                                  return setNodeDates(t, r.id, { startDate: cur?.startDate, endDate: v || undefined })
                                })
                              }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {cloudOpen && (
        <div
          className="mm-modal"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCloudOpen(false)
          }}
        >
          <div className="mm-modal__panel">
            <div className="mm-modal__header">
              <strong>DB 맵 불러오기</strong>
              <div className="mm-modal__actions">
                <button type="button" onClick={refreshCloudList}>
                  새로고침
                </button>
                <button type="button" onClick={() => setCloudOpen(false)}>
                  닫기
                </button>
              </div>
            </div>
            {cloudError ? <div className="mm-auth__error">{cloudError}</div> : null}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {cloudMaps.length ? (
                cloudMaps.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    style={{ textAlign: 'left' }}
                    onClick={() => {
                      loadCloud(m.id)
                    }}
                    title={m.updatedAt}
                  >
                    {m.title}
                  </button>
                ))
              ) : (
                <div style={{ opacity: 0.8 }}>저장된 맵이 없습니다.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {ctxMenu && (
        <div
          ref={ctxMenuRef}
          className="mm-ctx"
          style={{ left: (ctxMenuPos?.left ?? ctxMenu.x), top: (ctxMenuPos?.top ?? ctxMenu.y) }}
        >
          <button
            type="button"
            onClick={() => {
              setEditingId(ctxMenu.nodeId)
              setCtxMenu(null)
            }}
          >
            이름 변경
          </button>
          <button
            type="button"
            onClick={() => {
              commitTree((t) => toggleNodeTodo(t, ctxMenu.nodeId))
              setCtxMenu(null)
            }}
          >
            TODO 체크박스 전환
          </button>
          <div className="mm-ctx__section">
            <div className="mm-ctx__title">우선순위</div>
            <div className="mm-ctx__prio">
              {Array.from({ length: 10 }).map((_, i) => {
                const p = i + 1
                const active = tree.byId[ctxMenu.nodeId]?.priority === p
                return (
                  <button
                    key={p}
                    type="button"
                    className={active ? 'mm-ctx__prioBtn mm-ctx__prioBtn--active' : 'mm-ctx__prioBtn'}
                    onClick={() => {
                      commitTree((t) => setNodePriority(t, ctxMenu.nodeId, p))
                      setCtxMenu(null)
                    }}
                    aria-label={`우선순위 ${p}`}
                    title={`우선순위 ${p}`}
                  >
                    {p}
                  </button>
                )
              })}
              <button
                type="button"
                className="mm-ctx__prioBtn mm-ctx__prioBtn--clear"
                onClick={() => {
                  commitTree((t) => setNodePriority(t, ctxMenu.nodeId, undefined))
                  setCtxMenu(null)
                }}
              >
                해제
              </button>
            </div>
          </div>
          <div className="mm-ctx__section">
            <div className="mm-ctx__title">색상</div>
            <div className="mm-ctx__colors">
              {[
                '#0ea5e9',
                '#22c55e',
                '#f59e0b',
                '#ef4444',
                '#a855f7',
                '#14b8a6',
                '#e11d48',
                '#64748b',
                '#111827',
              ].map((c) => {
                const active = (tree.byId[ctxMenu.nodeId]?.color ?? '') === c
                return (
                  <button
                    key={c}
                    type="button"
                    className={active ? 'mm-ctx__color mm-ctx__color--active' : 'mm-ctx__color'}
                    style={{ background: c }}
                    onClick={() => {
                      commitTree((t) => setNodeColor(t, ctxMenu.nodeId, c))
                      setCtxMenu(null)
                    }}
                    aria-label={`색상 ${c}`}
                    title={c}
                  />
                )
              })}
              <button
                type="button"
                className="mm-ctx__colorClear"
                onClick={() => {
                  commitTree((t) => setNodeColor(t, ctxMenu.nodeId, undefined))
                  setCtxMenu(null)
                }}
              >
                기본색
              </button>
            </div>
          </div>
          <div className="mm-ctx__section">
            <div className="mm-ctx__title">글자색</div>
            <div className="mm-ctx__colors">
              {['#ffffff', '#0b0f1a', '#e2e8f0', '#fde68a', '#fecaca', '#bbf7d0', '#bfdbfe', '#e9d5ff'].map((c) => {
                const active = (tree.byId[ctxMenu.nodeId]?.textColor ?? '') === c
                return (
                  <button
                    key={c}
                    type="button"
                    className={active ? 'mm-ctx__color mm-ctx__color--active' : 'mm-ctx__color'}
                    style={{ background: c }}
                    onClick={() => {
                      commitTree((t) => setNodeTextColor(t, ctxMenu.nodeId, c))
                      setCtxMenu(null)
                    }}
                    aria-label={`글자색 ${c}`}
                    title={c}
                  />
                )
              })}
              <button
                type="button"
                className="mm-ctx__colorClear"
                onClick={() => {
                  commitTree((t) => setNodeTextColor(t, ctxMenu.nodeId, undefined))
                  setCtxMenu(null)
                }}
              >
                자동
              </button>
            </div>
          </div>
          <div className="mm-ctx__row">
            <span>시작</span>
            <input
              type="date"
              value={tree.byId[ctxMenu.nodeId]?.startDate ?? ''}
              onChange={(e) => {
                const v = e.target.value || undefined
                commitTree((t) => {
                  const cur = t.byId[ctxMenu.nodeId]
                  return setNodeDates(t, ctxMenu.nodeId, { startDate: v, endDate: cur?.endDate })
                })
              }}
            />
          </div>
          <div className="mm-ctx__row">
            <span>종료</span>
            <input
              type="date"
              value={tree.byId[ctxMenu.nodeId]?.endDate ?? ''}
              onChange={(e) => {
                const v = e.target.value || undefined
                commitTree((t) => {
                  const cur = t.byId[ctxMenu.nodeId]
                  return setNodeDates(t, ctxMenu.nodeId, { startDate: cur?.startDate, endDate: v })
                })
              }}
            />
          </div>
          <button
            type="button"
            className="mm-ctx__danger"
            onClick={() => {
              commitTree((t) => setNodeDates(t, ctxMenu.nodeId, { startDate: undefined, endDate: undefined }))
              setCtxMenu(null)
            }}
          >
            날짜 지우기
          </button>
        </div>
      )}
    </div>
  )
}
