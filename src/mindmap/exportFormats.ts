import type { TreeNode, TreeState } from './types'

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function walkDepthFirst(state: TreeState, id: string, visit: (node: TreeNode, depth: number) => void, depth = 0): void {
  const n = state.byId[id]
  if (!n) return
  visit(n, depth)
  for (const cid of n.children) {
    walkDepthFirst(state, cid, visit, depth + 1)
  }
}

/** 헤딩 레벨이 깊이에 따라 증가하는 마크다운 */
export function toMarkdown(state: TreeState): string {
  const lines: string[] = []
  walkDepthFirst(state, state.rootId, (node, depth) => {
    const h = Math.min(6, depth + 1)
    lines.push(`${'#'.repeat(h)} ${node.text.replace(/\n/g, ' ')}`)
  })
  return `${lines.join('\n')}\n`
}

export function toPlainIndented(state: TreeState): string {
  const lines: string[] = []
  walkDepthFirst(state, state.rootId, (node, depth) => {
    const pad = depth === 0 ? '' : '    '.repeat(depth - 1) + (depth === 1 ? '• ' : '- ')
    lines.push(`${pad}${node.text.replace(/\n/g, ' ')}`)
  })
  return `${lines.join('\n')}\n`
}

/** OPML 2.0 스타일 개요 */
export function toOpml(state: TreeState): string {
  const body: string[] = []

  function outline(id: string): string {
    const n = state.byId[id]
    if (!n) return ''
    const kids = n.children.map(outline).filter(Boolean)
    const open = `<outline text="${escapeXml(n.text)}">`
    if (kids.length === 0) return `${open}</outline>`
    return `${open}\n${kids.join('\n')}\n</outline>`
  }

  body.push(outline(state.rootId))

  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>Mindx export</title>
  </head>
  <body>
${body.join('\n')}
  </body>
</opml>
`
}

export function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
