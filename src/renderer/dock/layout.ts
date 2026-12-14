import { normalizeWorkspaceModel, type WorkspaceNode, type WorkspaceModel } from 'react-resizable-panels'
import type { WorkspaceView } from '../../shared/workspace'
export type Kind = 'chat' | 'index' | 'concept' | 'browser' | 'source' | 'links' | 'ledger' | 'claim'
/** R-DESK-22: what a tab of a concept, claim or session is called now, according to the workspace; `fallback` for any other tab. */
export function tabTitle(view: WorkspaceView, data: string | undefined, id: string, fallback: string): string {
  if (data === 'concept') {
    const c = view.concepts.find((x) => x.id === id)
    return c ? c.slug + '.md' : fallback
  }
  if (data === 'claim') return view.claims.find((x) => x.id === id)?.title ?? fallback
  if (data === 'chat') return view.sessions.find((x) => x.id === id)?.title ?? fallback
  return fallback
}

export function restoreLayout(view: WorkspaceView): WorkspaceModel<Kind> {
  const empty: WorkspaceModel<Kind> = { version: 1, root: { type: 'tabset', id: 'main', tabs: [] } }
  try {
    return (
      normalizeWorkspaceModel<Kind>(view.layout, {
        mapTab: ({ id, data, title }) => {
          if (
            (data === 'chat' && view.sessions.some((s) => s.id === id)) ||
            (data === 'index' && id === 'index') ||
            (data === 'concept' && view.concepts.some((c) => c.id === id)) ||
            (data === 'browser' && id.startsWith('web_')) ||
            (data === 'source' && id.startsWith('src|')) ||
            (data === 'links' && id.startsWith('lnk|')) ||
            (data === 'ledger' && id === 'ledger') ||
            (data === 'claim' && view.claims.some((c) => c.id === id))
          )
            return { id, data, title: tabTitle(view, data, id, title ?? '') }
          return null
        }
      }) ?? empty
    )
  } catch {
    return empty
  }
}
export function leaves(node: WorkspaceNode<Kind>): Extract<WorkspaceNode<Kind>, { type: 'tabset' }>[] {
  return node.type === 'tabset' ? [node] : node.children.flatMap(leaves)
}
