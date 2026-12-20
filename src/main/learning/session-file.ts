import { parse, stringify } from 'yaml'
import type { ChatMessage } from '../../shared/workspace'
import { splitFrontmatter } from '../fs/frontmatter'

/** R-CTX-07: sessions/sess_<id>.md */

export interface SessionMeta {
  id: string
  title: string
  concept_id: string | null
  question_id: string | null
  parent_session_id: string | null
  created_at: string
  summary: string
  summary_final: boolean
  /** Last message id covered by the final summary (R-CTX-05). */
  summary_upto: string | null
}

export interface SessionFile {
  meta: SessionMeta
  messages: ChatMessage[]
}

const HEADER = /^### (user|assistant)\n<!-- sinter: (\{.*\}) -->\n/gm

/** A message whose code block was never closed gets its closing fence, so a fence in a later message cannot be taken for its end. */
function closeFences(text: string): string {
  let fence = ''
  for (const line of text.split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && !line.slice(line.indexOf(marker) + marker.length).trim()) fence = ''
    } else if (marker && !(marker[0] === '`' && line.slice(line.indexOf(marker) + marker.length).includes('`'))) fence = marker
  }
  return fence ? `${text}${text.endsWith('\n') ? '' : '\n'}${fence}` : text
}

export function serializeSession({ meta, messages }: SessionFile): string {
  const body = messages
    .map((m) => {
      const { role, text, ...rest } = m
      return `### ${role}\n<!-- sinter: ${JSON.stringify(rest)} -->\n${closeFences(text)}\n`
    })
    .join('\n')
  return `---\n${stringify(meta)}---\n${body}`
}

/**
 * The message headers of a session body. A header-looking pair of lines inside a fenced code block (a message that quotes the format)
 * is text of that message; a fence that is never closed is not trusted to hide the headers after it.
 */
function realHeaders(body: string): RegExpExecArray[] {
  const found: RegExpExecArray[] = []
  // Where the closing fence lines are, read once: asking "is there one after here" per header would rescan the body each time.
  const closers = [...body.matchAll(/^ {0,3}(`{3,}|~{3,})[ \t]*$/gm)].map((m) => ({ at: m.index!, ch: m[1]![0]!, len: m[1]!.length }))
  const lastCloser = new Map<string, number>()
  const closed = (from: number, fence: string) => {
    const key = `${fence[0]}${fence.length}`
    let last = lastCloser.get(key)
    if (last === undefined) {
      last = -1
      for (const c of closers) if (c.ch === fence[0] && c.len >= fence.length) last = c.at
      lastCloser.set(key, last)
    }
    return last >= from
  }
  let fence = ''
  let scanned = 0
  for (const h of body.matchAll(HEADER)) {
    for (const line of body.slice(scanned, h.index).split('\n')) {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length && !line.slice(line.indexOf(marker) + marker.length).trim()) fence = ''
      } else if (marker && !(marker[0] === '`' && line.slice(line.indexOf(marker) + marker.length).includes('`'))) fence = marker
    }
    scanned = h.index!
    if (fence && closed(h.index! + h[0].length, fence)) continue
    fence = ''
    found.push(h as RegExpExecArray)
  }
  return found
}

export function parseSession(text: string): SessionFile {
  const { yaml, body } = splitFrontmatter(text)
  const fm = (yaml ? parse(yaml) : null) as Partial<SessionMeta> | null
  if (!fm?.id) throw new Error('Session file has no id')
  const meta: SessionMeta = {
    id: fm.id,
    title: fm.title ?? fm.id,
    concept_id: fm.concept_id ?? null,
    question_id: fm.question_id ?? null,
    parent_session_id: fm.parent_session_id ?? null,
    created_at: fm.created_at ?? '',
    summary: fm.summary ?? '',
    summary_final: fm.summary_final ?? false,
    summary_upto: fm.summary_upto ?? null
  }
  const messages: ChatMessage[] = []
  const headers = realHeaders(body)
  headers.forEach((h, i) => {
    const start = h.index! + h[0].length
    const end = i + 1 < headers.length ? headers[i + 1]!.index! : body.length
    const extra = JSON.parse(h[2]!) as Omit<ChatMessage, 'role' | 'text'>
    messages.push({ ...extra, role: h[1] as ChatMessage['role'], text: body.slice(start, end).replace(/\n\n?$/, '') })
  })
  return { meta, messages }
}
