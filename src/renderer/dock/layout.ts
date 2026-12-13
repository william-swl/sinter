import { normalizeWorkspaceModel, type WorkspaceNode, type WorkspaceModel } from 'react-resizable-panels'
import type { WorkspaceView } from '../../shared/workspace'
export type Kind = 'chat' | 'index' | 'concept' | 'browser' | 'source' | 'links' | 'ledger' | 'claim'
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
            return { id, data, title }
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
