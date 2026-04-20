export type TreeNode = {
  id: string
  text: string
  children: string[]
  /** todo 모드일 때 레이블 앞에 체크박스 표시 */
  todo?: boolean
  /** todo 체크 상태 */
  done?: boolean
  /** 우선순위 (1~10) */
  priority?: number
  /** 노드 색상 (CSS color string, e.g. #22c55e) */
  color?: string
  /** 글자색 (CSS color string). 있으면 자동 대비보다 우선 */
  textColor?: string
  /** YYYY-MM-DD */
  startDate?: string
  /** YYYY-MM-DD */
  endDate?: string
}

/** UI 테마 (CSS `data-theme`와 동기화) */
export type MindMapTheme = 'carbon' | 'paper' | 'ocean' | 'ember'

/** 자동 정렬(맵 스타일) */
export type MapLayoutStyle = 'logic' | 'logic-right' | 'logic-down' | 'radial'

export type EdgePathStyle = 'straight' | 'orthogonal' | 'bezier'

export type EdgeStyle = {
  path: EdgePathStyle
  width: 1 | 2 | 3 | 4
  dashed: boolean
}

export type TreeState = {
  rootId: string
  byId: Record<string, TreeNode>
  /** 노드 id → 캔버스 좌표. 없으면 자동 레이아웃 값 사용 */
  positions?: Record<string, { x: number; y: number }>
  /** 자식 가지를 접어 둔 부모 노드 id 목록 */
  collapsed?: string[]
  theme?: MindMapTheme
  edgeStyle?: EdgeStyle
  layoutStyle?: MapLayoutStyle
}

export const STORAGE_KEY = 'mindx-tree-v2'

/** 이전 버전 저장 키 (마이그레이션) */
export const LEGACY_STORAGE_KEY = 'mindx-tree-v1'
