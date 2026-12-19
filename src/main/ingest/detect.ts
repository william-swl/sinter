import { extname } from 'node:path'
import JSZip from 'jszip'
import type { RawKind } from '../../shared/workspace'

/** The one list of source-code extensions: what the file picker offers is what ingest accepts. */
export const CODE_EXT = new Set(['.py', '.ts', '.tsx', '.js', '.mjs', '.jsx', '.go', '.rs', '.java', '.kt', '.c', '.h', '.cpp', '.rb', '.swift', '.sh', '.r', '.sql', '.json', '.yaml', '.yml'])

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

/** R-BRW-02: the extension a fetched document should be stored under, decided by its bytes and not by its URL. */
export async function documentExtension(bytes: Buffer): Promise<'.pdf' | '.docx' | '.xlsx' | '.pptx' | '.html'> {
  if (bytes.subarray(0, 5).toString() === '%PDF-') return '.pdf'
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    try {
      const zip = await JSZip.loadAsync(bytes)
      if (zip.file('word/document.xml')) return '.docx'
      if (zip.file('xl/workbook.xml')) return '.xlsx'
      if (zip.file('ppt/presentation.xml')) return '.pptx'
    } catch {
      // Not a readable ZIP: treat it like any other page.
    }
  }
  return '.html'
}
