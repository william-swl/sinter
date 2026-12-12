import { readFile, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { z } from 'zod'
import type { RawCacheMeta } from '../../shared/schema'
import type { IngestStatus } from '../../shared/workspace'
import type { FileChange, Writer } from '../fs/writer'
import { sha256 } from '../fs/internal-writes'
import { invokeJson } from '../learning/structured'
import { TaskError, toTaskProblem } from '../learning/problems'
import type { Logger } from '../observability/logger'
import { withTrace } from '../observability/trace'
import type { ProviderRouter } from '../providers/router'
import type { ContentBlock } from '../providers/types'
import { cacheIdFor, cachePath, readMeta } from './cache'
import { rawKind } from './detect'
import { htmlToMarkdown } from './html'
import { assessPdf, extractPdf, pdfLines, renderPages } from './pdf'
import { markdownSections, splitByHeadings, type Section, type SplitResult } from './sections'

export const VISION_BATCH = 4
export const SUMMARY_INPUT_CHARS = 1200
export const SUMMARY_FALLBACK_CHARS = 200

export interface PipelineDeps {
  root: string
  writer: Writer
  router: () => ProviderRouter | null
  logger?: Logger
  /** R-KICK: run cold-start extraction for a freshly indexed document. */
  kickoff: (meta: RawCacheMeta, text: string) => Promise<void>
  onStatus: (statuses: IngestStatus[]) => void
  /** A file finished (cache written / reused); refresh views. */
  onIndexed: () => void
  now?: () => Date
}

const SummariesSchema = z.object({ summaries: z.array(z.object({ id: z.string(), summary: z.string() })) })

const VISION_SYSTEM = [
  'You transcribe images of PDF pages into Markdown.',
  'Preserve headings (#, ##, ###), lists, tables (GitHub Markdown) and math (LaTeX in $…$ or $$…$$).',
  'Output only the transcription. Start each page with a line `<!-- page N -->` using the page numbers given.'
].join(' ')

/** Split a vision reply on `<!-- page N -->` markers; without markers the whole reply belongs to the first page. */
export function splitVisionReply(reply: string, pages: number[]): Map<number, string> {
  const out = new Map<number, string>(pages.map((p) => [p, '']))
  const parts = reply.split(/<!--\s*page\s+(\d+)\s*-->/i)
  if (parts.length === 1) {
    out.set(pages[0]!, reply.trim())
    return out
  }
  for (let i = 1; i < parts.length; i += 2) {
    const n = Number(parts[i])
    if (out.has(n)) out.set(n, (parts[i + 1] ?? '').trim())
  }
  return out
}

/** R-ING-10: `name.ext`, `name (2).ext`, `name (3).ext`… */
export async function uniqueRawName(root: string, name: string): Promise<string> {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${stem} (${n})${ext}`
    if (!(await stat(join(root, 'raw', candidate)).then(() => true, () => false))) return `raw/${candidate}`
  }
}

/** R-ING-10 / R-ING-11: serial ingest queue for one workspace. */
export class IngestPipeline {
  private readonly statuses = new Map<string, IngestStatus>()
  private readonly queue: string[] = []
  private running = false
  private idle: Promise<void> = Promise.resolve()
  private resolveIdle: (() => void) | null = null

  constructor(private readonly deps: PipelineDeps) {}

  list(): IngestStatus[] {
    return [...this.statuses.values()]
  }

  private set(file: string, status: Omit<IngestStatus, 'file'> | null): void {
    if (status) this.statuses.set(file, { file, ...status })
    else this.statuses.delete(file)
    this.deps.onStatus(this.list())
  }

  enqueue(file: string): void {
    const current = this.statuses.get(file)
    if (current && current.state !== 'failed') return
    this.queue.push(file)
    this.set(file, { state: 'queued' })
    void this.pump()
  }

  /** Copy files from outside into raw/ (unique names) and queue them. Returns the new raw/ paths. */
  async importFiles(paths: string[]): Promise<string[]> {
    const added: string[] = []
    for (const abs of paths) {
      const rel = await uniqueRawName(this.deps.root, basename(abs))
      const content = await readFile(abs)
      await this.deps.writer.commit([{ path: rel, content }], { actor: 'user', reason: `import ${basename(abs)}` })
      added.push(rel)
      this.enqueue(rel)
    }
    return added
  }

  /** Resolves when the queue is empty and nothing is running. */
  whenIdle(): Promise<void> {
    return this.running || this.queue.length ? this.idle : Promise.resolve()
  }

  private async pump(): Promise<void> {
    if (this.running) return
    this.running = true
    this.idle = new Promise((r) => (this.resolveIdle = r))
    while (this.queue.length) {
      const file = this.queue.shift()!
      await withTrace(() => this.process(file))
    }
    this.running = false
    this.resolveIdle?.()
  }

  private async process(file: string): Promise<void> {
    const { root, logger } = this.deps
    try {
      this.set(file, { state: 'parsing' })
      const bytes = await readFile(join(root, file))
      const sha = sha256(bytes)
      const id = cacheIdFor(sha)
      let meta = await readMeta(root, id)
      let text: string
      if (meta) {
        // R-ING-02: same content already indexed; remember the alias, skip parsing.
        if (meta.source !== file && !meta.aliases.includes(file)) {
          meta = { ...meta, aliases: [...meta.aliases, file] }
          await this.writeMeta(meta)
        }
        text = await readFile(join(root, cachePath(id, 'text.md')), 'utf-8')
      } else {
        const parsed = await this.parse(file, bytes, id)
        meta = { id, source: file, aliases: [], sha256: sha, ...parsed.meta, kickoff_done: false, created_at: (this.deps.now?.() ?? new Date()).toISOString() }
        text = parsed.text
        this.set(file, { state: 'summarizing' })
        meta = { ...meta, sections: await this.summarize(meta, text) }
        await this.deps.writer.commit(
          [
            { path: cachePath(id, 'meta.json'), content: `${JSON.stringify(meta, null, 2)}\n` },
            { path: cachePath(id, 'text.md'), content: text }
          ],
          { actor: 'system', reason: `ingest ${file}` }
        )
      }
      if (!meta.kickoff_done) {
        this.set(file, { state: 'kickoff' })
        await this.deps.kickoff(meta, text)
        meta = { ...meta, kickoff_done: true }
        await this.writeMeta(meta)
      }
      logger?.log('ingest.done', { file, cache_id: id, mode: meta.mode, sections: meta.sections.length, vision_pages: meta.vision_pages.length })
      this.set(file, null)
      this.deps.onIndexed()
    } catch (e) {
      const problem = toTaskProblem(e)
      logger?.log('error.caught', { where: 'ingest', file, problem, error: e as Error })
      this.set(file, { state: 'failed', problem })
    }
  }

  private writeMeta(meta: RawCacheMeta): Promise<unknown> {
    return this.deps.writer.commit([{ path: cachePath(meta.id, 'meta.json'), content: `${JSON.stringify(meta, null, 2)}\n` }], { actor: 'system', reason: 'update raw cache' })
  }

  private async parse(file: string, bytes: Buffer, id: string): Promise<{ text: string; meta: Pick<RawCacheMeta, 'kind' | 'mode' | 'title' | 'pages' | 'vision_pages' | 'sections'> }> {
    const kind = rawKind(file)
    const name = basename(file)
    if (kind === 'other') throw new TaskError({ kind: 'unsupported', ext: extname(file).toLowerCase() || name })
    if (kind === 'code') {
      const text = bytes.toString('utf-8')
      return { text, meta: { kind, mode: 'code', title: name, vision_pages: [], sections: [{ id: 's1', title: name, start: 0, end: text.length, summary: '' }] } }
    }
    if (kind === 'text') {
      const split = markdownSections(bytes.toString('utf-8'), name)
      return { text: split.text, meta: { kind, mode: 'plain', title: name, vision_pages: [], sections: split.sections } }
    }
    if (kind === 'web') {
      const { title, markdown } = htmlToMarkdown(bytes.toString('utf-8'), name)
      const split = markdownSections(markdown, title)
      return { text: split.text, meta: { kind, mode: 'html', title, vision_pages: [], sections: split.sections } }
    }

    let pages
    try {
      pages = await extractPdf(new Uint8Array(bytes))
    } catch (e) {
      throw new TaskError({ kind: 'unreadable', message: (e as Error).message })
    }
    const { visionPages } = assessPdf(pages)
    const transcripts = visionPages.length ? await this.vision(file, bytes, id, visionPages) : new Map<number, string>()
    const { lines, pageStarts } = pdfLines(pages, transcripts)
    let split: SplitResult = splitByHeadings(lines)
    if (!split.sections.length) split = perPageSections(lines.map((l) => l.text), pageStarts)
    const title = split.sections.find((s) => s.title !== '(front matter)')?.title ?? name
    const mode = visionPages.length === 0 ? 'text' : visionPages.length === pages.length ? 'vision' : 'mixed'
    return { text: split.text, meta: { kind, mode, title, pages: pages.length, vision_pages: visionPages, sections: split.sections } }
  }

  /** R-ING-07: render (or reuse) page images, transcribe in batches of four. */
  private async vision(file: string, bytes: Buffer, id: string, numbers: number[]): Promise<Map<number, string>> {
    const router = this.deps.router()
    if (!router) throw new TaskError({ kind: 'no_route', task: 'pdf_vision' })
    const total = numbers.length
    this.set(file, { state: 'vision', progress: { done: 0, total } })
    const images = new Map<number, Buffer>()
    const missing: number[] = []
    for (const n of numbers) {
      const cached = await readFile(join(this.deps.root, cachePath(id, `pages/p-${n}.png`))).catch(() => null)
      if (cached) images.set(n, cached)
      else missing.push(n)
    }
    if (missing.length) {
      const rendered = await renderPages(new Uint8Array(bytes), missing)
      const writes: FileChange[] = []
      for (const [n, png] of rendered) {
        images.set(n, png)
        writes.push({ path: cachePath(id, `pages/p-${n}.png`), content: png })
      }
      await this.deps.writer.commit(writes, { actor: 'system', reason: `render pages ${file}` })
    }
    const transcripts = new Map<number, string>()
    for (let i = 0; i < numbers.length; i += VISION_BATCH) {
      const batch = numbers.slice(i, i + VISION_BATCH)
      const content: ContentBlock[] = [
        { type: 'text', text: `Pages ${batch.join(', ')} of ${basename(file)}.` },
        ...batch.map((n) => ({ type: 'image' as const, mediaType: 'image/png', dataBase64: images.get(n)!.toString('base64') }))
      ]
      const result = await router.invoke('pdf_vision', { systemPrompt: VISION_SYSTEM, messages: [{ role: 'user', content }] })
      for (const [n, md] of splitVisionReply(result.text, batch)) transcripts.set(n, md)
      this.set(file, { state: 'vision', progress: { done: Math.min(i + VISION_BATCH, total), total } })
    }
    return transcripts
  }

  /** R-ING-08: one-sentence summaries per section; falls back to the first 200 characters. */
  private async summarize(meta: Pick<RawCacheMeta, 'title' | 'sections'>, text: string): Promise<Section[]> {
    const fallback = (s: Section) => text.slice(s.start, s.end).replace(/\s+/g, ' ').trim().slice(0, SUMMARY_FALLBACK_CHARS)
    const router = this.deps.router()
    let summaries = new Map<string, string>()
    if (router) {
      try {
        const input = meta.sections.map((s) => `[${s.id}] ${s.title}\n${text.slice(s.start, s.end).slice(0, SUMMARY_INPUT_CHARS)}`).join('\n\n---\n\n')
        const out = await invokeJson(
          router,
          'raw_router',
          {
            systemPrompt: 'Summarize each section of the document in one sentence, in the language of the section. Return {"summaries":[{"id","summary"}]}.',
            messages: [{ role: 'user', content: `Document: ${meta.title}\n\n${input}` }]
          },
          SummariesSchema
        )
        summaries = new Map(out.summaries.map((s) => [s.id, s.summary.trim()]))
      } catch (e) {
        this.deps.logger?.log('error.caught', { where: 'ingest.summaries', problem: toTaskProblem(e) })
      }
    }
    return meta.sections.map((s) => ({ ...s, summary: summaries.get(s.id) || fallback(s) }))
  }
}

/** R-ING-05: no headings in a PDF → one section per page. */
function perPageSections(lineTexts: string[], pageStarts: number[]): SplitResult {
  const text = lineTexts.join('\n')
  const offsets: number[] = []
  let acc = 0
  for (const t of lineTexts) {
    offsets.push(acc)
    acc += t.length + 1
  }
  const sections: Section[] = pageStarts.map((lineIndex, i) => {
    const start = offsets[lineIndex] ?? text.length
    const nextLine = pageStarts[i + 1]
    const end = nextLine === undefined ? text.length : Math.max(start, (offsets[nextLine] ?? text.length) - 1)
    return { id: `s${i + 1}`, title: `Page ${i + 1}`, start, end, summary: '' }
  })
  return { text, sections }
}

