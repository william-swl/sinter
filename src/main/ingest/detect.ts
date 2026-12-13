import { extname } from 'node:path'
import type { RawKind } from '../../shared/workspace'

const CODE_EXT = new Set(['.py', '.ts', '.tsx', '.js', '.mjs', '.jsx', '.go', '.rs', '.java', '.kt', '.c', '.h', '.cpp', '.rb', '.swift', '.sh', '.r', '.sql', '.json', '.yaml', '.yml'])

/** R-ING-01 */
export function rawKind(file: string): RawKind {
  const ext = extname(file).toLowerCase()
  if (ext === '.pdf') return 'pdf'
  if (ext === '.html' || ext === '.htm') return 'web'
  if (ext === '.docx') return 'docx'
  if (ext === '.xlsx') return 'xlsx'
  if (ext === '.pptx') return 'pptx'
  if (ext === '.md' || ext === '.txt') return 'text'
  if (CODE_EXT.has(ext)) return 'code'
  return 'other'
}
