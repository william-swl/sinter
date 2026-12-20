import { readFile, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { z } from 'zod'
import type { RawCacheMeta, RenderProblem } from '../../shared/schema'
import type { ImportResult, IngestStatus } from '../../shared/workspace'
import type { FileChange, Writer } from '../fs/writer'
import { sha256 } from '../fs/internal-writes'
import { extractShortDoc, SHORT_DOC_CHARS, type FrameworkOutput } from '../learning/framework'
import { invokeJson } from '../learning/structured'
import { TaskError, toTaskProblem } from '../learning/problems'
import type { Logger } from '../observability/logger'
import { withTrace } from '../observability/trace'
import type { ProviderRouter } from '../providers/router'
import type { ContentBlock } from '../providers/types'
import { cacheIdFor, cachePath, readMeta } from './cache'
import { buildChunks, type PageRange } from './chunks'
import { rawKind } from './detect'
import { decodeHtml, decodeText, htmlToMarkdown } from './html'
import { docxToMarkdown } from './docx'
import { findSoffice, renderPptxToPdf, RenderError } from './office-render'
import { pptxToIndex, type PptxIndex } from './pptx'
import { xlsxToIndex } from './xlsx'
import { assessPdf, extractPdf, pdfLines, renderPages } from './pdf'
import { markdownSections, splitByHeadings, type Section, type SplitResult } from './sections'

export const VISION_BATCH = 4
/** The largest file taken in by importing, and how long deleting waits for a running ingest to stop. */
export const MAX_IMPORT_BYTES = 200 * 1024 * 1024
const STOP_WAIT_MS = 30_000
export const SUMMARY_INPUT_CHARS = 1200
export const SUMMARY_FALLBACK_CHARS = 200

export interface PipelineDeps {
  root: string
  writer: Writer
  router: () => ProviderRouter | null
  logger?: Logger
  /** R-KICK: run cold-start extraction for a freshly indexed document; a short document may bring its own plan. */
  kickoff: (meta: RawCacheMeta, text: string, output?: FrameworkOutput, signal?: AbortSignal) => Promise<void>
  /** R-FW-03: web notes for a short document's combined call; empty when there is no search. */
  notes?: (meta: RawCacheMeta, signal?: AbortSignal) => Promise<string>
  onStatus: (statuses: IngestStatus[]) => void
  /** A file finished (cache written / reused); refresh views. */
  onIndexed: () => void
  now?: () => Date
  /** R-ING-21: LibreOffice location (`null` = not installed) and timeout; discovered on demand when unset. */
  office?: { soffice?: string | null; timeoutMs?: number; /** Environment for finding and running `soffice` (the login shell's PATH). */ env?: () => Promise<NodeJS.ProcessEnv> }
}

const SummariesSchema = z.object({ summaries: z.array(z.object({ id: z.string(), summary: z.string() })) })

const VISION_SYSTEM = [
  'You transcribe images of PDF pages into Markdown.',
  'Preserve headings (#, ##, ###), lists, tables (GitHub Markdown) and math (LaTeX in $…$ or $$…$$).',
  'Output only the transcription. Start each page with a line `<!-- page N -->` using the page numbers given.'
].join(' ')

// Only reuse PNGs generated with the configured scan decoders.
const PAGE_IMAGE_DIR = 'pages-v2'

/**
 * R-ING-07: a vision reply must contain exactly one non-empty marker per requested page, in request order.
 * Missing, extra, duplicate, out-of-order or blank pages fail the batch instead of being assigned to page one.
 */
export function splitVisionReply(reply: string, pages: number[]): Map<number, string> {
  const matches = [...reply.matchAll(/<!--\s*page\s+(\d+)\s*-->/gi)]
  if (!matches.length) throw new TaskError({ kind: 'invalid_output', message: 'Vision reply has no page markers' })
  if (reply.slice(0, matches[0]!.index).trim()) throw new TaskError({ kind: 'invalid_output', message: 'Vision reply has text before the first page marker' })
  if (matches.length !== pages.length)
    throw new TaskError({ kind: 'invalid_output', message: `Vision reply has ${matches.length} page sections for ${pages.length} requested pages` })
  const out = new Map<number, string>()
  for (const [i, page] of pages.entries()) {
    const marker = matches[i]!
    const actual = Number(marker[1])
    if (actual !== page) throw new TaskError({ kind: 'invalid_output', message: `Vision reply page ${actual} arrived where page ${page} was requested` })
    const start = marker.index! + marker[0].length
    const end = i + 1 < matches.length ? matches[i + 1]!.index! : reply.length
    const content = reply.slice(start, end).trim()
    if (!content) throw new TaskError({ kind: 'invalid_output', message: `Vision reply for page ${page} is empty` })
    out.set(page, content)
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
  private readonly queue: { file: string; reingest: boolean }[] = []
  /** Files asked for again while they were stopping; whether the new run is a re-ingest (R-ING-25). */
  private readonly restart = new Map<string, boolean>()
  private running = false
  private disposed = false
  /** The file being ingested and the switch that cancels just that file (R-ING-25). */
  private job: { file: string; controller: AbortController } | null = null
  private idle: Promise<void> = Promise.resolve()
  private resolveIdle: (() => void) | null = null

  constructor(private readonly deps: PipelineDeps) {}

  list(): IngestStatus[] {
    return [...this.statuses.values()]
  }

  private set(file: string, status: Omit<IngestStatus, 'file'> | null): void {
    // R-ING-25: once a stop was asked for, later progress reports of the dying run do not bring the old state back.
    if (status && this.statuses.get(file)?.state === 'canceling') return
    if (status) this.statuses.set(file, { file, ...status })
    else this.statuses.delete(file)
    this.deps.onStatus(this.list())
  }

  /** R-ING-13: a normal enqueue reuses a valid cache; `reingest` rebuilds it on explicit request. */
  enqueue(file: string, opts: { reingest?: boolean } = {}): void {
    if (this.disposed) return
    const reingest = opts.reingest === true
    // R-ING-25: a file that is still stopping is started again as soon as it has stopped, once, however often it is asked for.
    if (this.statuses.get(file)?.state === 'canceling') {
      this.restart.set(file, (this.restart.get(file) ?? false) || reingest)
      return
    }
    // R-ING-13: one waiting entry per file; asking again to re-ingest upgrades it instead of adding a second one.
    const waiting = this.queue.find((q) => q.file === file)
    if (waiting) {
      waiting.reingest ||= reingest
      return
    }
    const current = this.statuses.get(file)
    if (current && current.state !== 'failed' && !reingest) return
    this.queue.push({ file, reingest })
    this.set(file, { state: 'queued' })
    void this.pump()
  }

  /** Copy files from outside into raw/ (unique names) and queue them. Returns the new raw/ paths. */
  async importFiles(paths: string[]): Promise<ImportResult> {
    // Picking a free name and writing it are one step at a time, so two imports of the same name cannot take the same one.
    const run = () => this.importOne(paths)
    const result = this.importing.then(run, run)
    this.importing = result.then(() => undefined, () => undefined)
    return result
  }
  private importing: Promise<void> = Promise.resolve()

  private async importOne(paths: string[]): Promise<ImportResult> {
    const added: string[] = []
    const failed: ImportResult['failed'] = []
    for (const abs of paths) {
      // One file that cannot be read or written does not stop the ones after it.
      try {
        const info = await stat(abs)
        if (!info.isFile()) throw new Error('Not a file')
        // The writer takes the whole content, so a very large file is refused before it is read into memory.
        if (info.size > MAX_IMPORT_BYTES) throw new Error(`File is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB`)
        const rel = await uniqueRawName(this.deps.root, basename(abs))
        const content = await readFile(abs)
        await this.deps.writer.commit([{ path: rel, content, expected: null }], { actor: 'user', reason: `import ${basename(abs)}` })
        added.push(rel)
        this.enqueue(rel)
      } catch (e) {
        failed.push({ path: abs, reason: (e as Error).message })
      }
    }
    return { added, failed }
  }

  /** R-ING-25: take a file out of the queue, or stop it if it is the one running. */
  cancel(file: string): void {
    const i = this.queue.findIndex((q) => q.file === file)
    if (i >= 0) {
      this.queue.splice(i, 1)
      this.set(file, null)
    } else if (this.job?.file === file && this.statuses.get(file)?.state !== 'canceling') {
      this.set(file, { state: 'canceling' })
      this.job.controller.abort()
    }
    this.restart.delete(file)
  }

  /** Cancel a file and wait until it is no longer being worked on, so nothing it was writing lands after a delete. */
  async stop(file: string): Promise<void> {
    this.cancel(file)
    const deadline = Date.now() + STOP_WAIT_MS
    while (this.job?.file === file) {
      // Work that ignores the cancellation must not hang whoever is waiting (a delete) forever.
      if (Date.now() > deadline) throw new Error('The ingest did not stop in time; try again in a moment')
      await new Promise((r) => setTimeout(r, 10))
    }
  }

  /** The router for the current file: its calls stop when that file is cancelled. */
  private router(): ProviderRouter | null {
    const router = this.deps.router()
    return this.job ? (router?.withSignal(this.job.controller.signal) ?? null) : router
  }

  /** Workspace closing: drop what is still queued; the running file stops through the cancelled router. */
  dispose(): void {
    this.disposed = true
    this.job?.controller.abort()
    for (const { file } of this.queue.splice(0)) this.set(file, null)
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
      const next = this.queue.shift()!
      await withTrace(() => this.process(next.file, next.reingest))
    }
    this.running = false
    this.resolveIdle?.()
  }

  private async process(file: string, reingest = false): Promise<void> {
    const { root, logger } = this.deps
    const job = { file, controller: new AbortController() }
    this.job = job
    try {
      this.set(file, { state: 'parsing' })
      const bytes = await readFile(join(root, file))
      const sha = sha256(bytes)
      const id = cacheIdFor(sha)
      const existing = await readMeta(root, id)
      let meta = existing
      let text: string
      let kickoffOutput: FrameworkOutput | null = null
      // A cache whose text is gone (cleaned by hand, or never finished) cannot be reused: the file is parsed again.
      const cachedText = meta && !reingest ? await readFile(join(root, cachePath(id, 'text.md')), 'utf-8').catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? null : Promise.reject(e))) : null
      if (meta && cachedText !== null) {
        // R-ING-02: same content already indexed; remember the alias, skip parsing.
        if (meta.source !== file && !meta.aliases.includes(file)) {
          meta = { ...meta, aliases: [...meta.aliases, file] }
          job.controller.signal.throwIfAborted()
          await this.writeMeta(meta)
        }
        text = cachedText
      } else {
        const parsed = await this.parse(file, bytes, id)
        meta = {
          id,
          source: file,
          // The earlier path of this content stays reachable when it is ingested again under another name.
          aliases: existing ? [...new Set([existing.source, ...existing.aliases])].filter((a) => a !== file) : [],
          sha256: sha,
          ...parsed.meta,
          parser_version: 2,
          // R-ING-13: a parser refresh keeps the alias list and the completed cold start.
          kickoff_done: existing?.kickoff_done ?? false,
          created_at: existing?.created_at ?? (this.deps.now?.() ?? new Date()).toISOString()
        }
        text = parsed.text
        job.controller.signal.throwIfAborted()
        this.set(file, { state: 'summarizing' })
        const prepared = await this.summarize(meta, text, !meta.kickoff_done)
        meta = { ...meta, sections: prepared.sections }
        job.controller.signal.throwIfAborted()
        // Parse and summarise first; the old cache stays readable until this commit succeeds.
        await this.deps.writer.commit(
          [
            { path: cachePath(id, 'meta.json'), content: `${JSON.stringify(meta, null, 2)}\n` },
            { path: cachePath(id, 'text.md'), content: text }
          ],
          { actor: 'system', reason: `${reingest ? 'reingest' : 'ingest'} ${file}` }
        )
        kickoffOutput = prepared.kickoff
      }
      if (!meta.kickoff_done) {
        job.controller.signal.throwIfAborted()
        this.set(file, { state: 'kickoff' })
        await this.deps.kickoff(meta, text, kickoffOutput ?? undefined, job.controller.signal)
        job.controller.signal.throwIfAborted()
        meta = { ...meta, kickoff_done: true }
        await this.writeMeta(meta)
      }
      logger?.log('ingest.done', { file, cache_id: id, mode: meta.mode, sections: meta.sections.length, vision_pages: meta.vision_pages.length })
      this.set(file, null)
      this.deps.onIndexed()
    } catch (e) {
      // R-ING-25: a cancelled file is neither done nor failed; it goes back to how it was before.
      if (job.controller.signal.aborted) {
        logger?.log('ingest.cancelled', { file })
        this.statuses.delete(file)
        this.deps.onStatus(this.list())
        const again = this.restart.get(file)
        this.restart.delete(file)
        if (again !== undefined && !this.disposed) this.enqueue(file, { reingest: again })
        return
      }
      const problem = toTaskProblem(e)
      logger?.log('error.caught', { where: 'ingest', file, problem, error: e as Error })
      this.set(file, { state: 'failed', problem })
    } finally {
      this.job = null
    }
  }

  private writeMeta(meta: RawCacheMeta): Promise<unknown> {
    return this.deps.writer.commit([{ path: cachePath(meta.id, 'meta.json'), content: `${JSON.stringify(meta, null, 2)}\n` }], { actor: 'system', reason: 'update raw cache' })
  }

  private async parse(
    file: string,
    bytes: Buffer,
    id: string
  ): Promise<{ text: string; meta: Pick<RawCacheMeta, 'kind' | 'mode' | 'title' | 'pages' | 'vision_pages' | 'page_routes' | 'render_problem' | 'chunks' | 'sections'> }> {
    const kind = rawKind(file)
    const name = basename(file)
    if (kind === 'other') throw new TaskError({ kind: 'unsupported', ext: extname(file).toLowerCase() || name })
    if (kind === 'code') {
      const text = decodeText(bytes)
      const sections = [{ id: 's1', title: name, start: 0, end: text.length, summary: '' }]
      return {
        text,
        meta: { kind, mode: 'code', title: name, vision_pages: [], page_routes: [], render_problem: null, chunks: buildChunks(text, sections), sections }
      }
    }
    if (kind === 'text') {
      const split = markdownSections(decodeText(bytes), name)
      return {
        text: split.text,
        meta: { kind, mode: 'plain', title: name, vision_pages: [], page_routes: [], render_problem: null, chunks: buildChunks(split.text, split.sections), sections: split.sections }
      }
    }
    if (kind === 'docx') {
      let converted
      try {
        converted = await docxToMarkdown(bytes, name)
      } catch (e) {
        throw new TaskError({ kind: 'unreadable', message: (e as Error).message })
      }
      const split = markdownSections(converted.markdown, converted.title, 6)
      return {
        text: split.text,
        meta: { kind, mode: 'docx', title: converted.title, vision_pages: [], page_routes: [], render_problem: null, chunks: buildChunks(split.text, split.sections), sections: split.sections }
      }
    }
    if (kind === 'xlsx') {
      let index
      try {
        index = await xlsxToIndex(bytes)
      } catch (e) {
        throw new TaskError({ kind: 'unreadable', message: (e as Error).message })
      }
      return {
        text: index.text,
        meta: { kind, mode: 'xlsx', title: name, vision_pages: [], page_routes: [], render_problem: null, chunks: index.chunks, sections: index.sections }
      }
    }
    if (kind === 'pptx') {
      let index
      try {
        index = await this.pptx(file, bytes, id)
      } catch (e) {
        // A model or route failure, or a cancel, keeps its own meaning; only an unknown parse failure is "unreadable".
        if (e instanceof TaskError || (e as Error)?.name === 'AbortError' || this.job?.controller.signal.aborted) throw e
        throw new TaskError({ kind: 'unreadable', message: (e as Error).message })
      }
      return {
        text: index.text,
        meta: { kind, mode: 'pptx', title: name, vision_pages: index.visionPages, page_routes: index.page_routes, render_problem: index.renderProblem, chunks: index.chunks, sections: index.sections }
      }
    }
    if (kind === 'web') {
      const { title, markdown } = htmlToMarkdown(decodeHtml(bytes), name)
      const split = markdownSections(markdown, title)
      return {
        text: split.text,
        meta: { kind, mode: 'html', title, vision_pages: [], page_routes: [], render_problem: null, chunks: buildChunks(split.text, split.sections), sections: split.sections }
      }
    }

    let document
    try {
      document = await extractPdf(new Uint8Array(bytes))
    } catch (e) {
      throw new TaskError({ kind: 'unreadable', message: (e as Error).message })
    }
    const { pages, outline } = document
    if (!pages.length) throw new TaskError({ kind: 'unreadable', message: 'The PDF has no pages' })
    const assessment = assessPdf(pages)
    const { visionPages } = assessment
    const transcripts = visionPages.length ? await this.vision(file, bytes, id, visionPages) : new Map<number, string>()
    const { lines, pageStarts, pageRanges } = pdfLines(pages, transcripts, outline)
    let split: SplitResult = splitByHeadings(lines)
    if (!split.sections.length) split = perPageSections(lines.map((l) => l.text), pageStarts)
    const title = split.sections.find((s) => s.title !== '(front matter)')?.title ?? name
    const mode = visionPages.length === 0 ? 'text' : visionPages.length === pages.length ? 'vision' : 'mixed'
    return {
      text: split.text,
      meta: {
        kind,
        mode,
        title,
        pages: pages.length,
        vision_pages: visionPages,
        render_problem: null,
        page_routes: assessment.pages.map(({ page, route, reasons }) => ({ page, route, reasons })),
        chunks: buildChunks(split.text, split.sections, pageRanges as PageRange[]),
        sections: split.sections
      }
    }
  }

  /** R-ING-21: native PPTX index, plus visual transcripts of the risky visible slides when LibreOffice can render them. */
  private async pptx(file: string, bytes: Buffer, id: string): Promise<PptxIndex & { visionPages: number[]; renderProblem: RenderProblem | null }> {
    const native = await pptxToIndex(bytes)
    const risky = native.slides.filter((s) => s.risks.length && !s.hidden).map((s) => s.number)
    if (!risky.length) return { ...native, visionPages: [], renderProblem: null }
    let pdf: Buffer
    let pdfPageOf: Map<number, number>
    try {
      this.set(file, { state: 'rendering' })
      const env = (await this.deps.office?.env?.()) ?? process.env
      const soffice = this.deps.office && 'soffice' in this.deps.office ? (this.deps.office.soffice ?? null) : await findSoffice(env)
      pdf = await renderPptxToPdf(bytes, {
        soffice,
        env,
        ...(this.job ? { signal: this.job.controller.signal } : {}),
        ...(this.deps.office?.timeoutMs ? { timeoutMs: this.deps.office.timeoutMs } : {})
      })
      let pdfPages: number
      try {
        pdfPages = (await extractPdf(new Uint8Array(pdf))).pages.length
      } catch {
        throw new RenderError('failed', 'The rendered PDF could not be read')
      }
      // LibreOffice leaves hidden slides out, so PDF page k belongs to the k-th visible slide.
      const visible = native.slides.filter((s) => !s.hidden)
      if (pdfPages !== visible.length) {
        const problem: RenderProblem = { cause: 'mapping', pages: risky, pdf_pages: pdfPages, slides: visible.length }
        throw Object.assign(new RenderError('mapping', `Rendered ${pdfPages} pages for ${visible.length} visible slides`), { problem })
      }
      pdfPageOf = new Map(visible.map((s, i) => [s.number, i + 1]))
    } catch (e) {
      if (this.job?.controller.signal.aborted) throw e
      const known = (e as { problem?: RenderProblem }).problem
      const problem: RenderProblem = known ?? { cause: e instanceof RenderError ? e.cause : 'failed', pages: risky, detail: (e as Error).message }
      this.deps.logger?.log('ingest.degraded', { file, cause: problem.cause, pages: problem.pages, detail: problem.detail ?? null })
      return { ...(await pptxToIndex(bytes, { notRendered: risky })), visionPages: [], renderProblem: problem }
    }
    // Reading the rendered slides is the model's job, not LibreOffice's: a missing route, key or a rate limit is that task's own problem and is raised as such, not filed as a rendering failure.
    const transcripts = await this.vision(file, pdf, id, risky.map((n) => pdfPageOf.get(n)!))
    const visual = new Map(risky.map((n) => [n, transcripts.get(pdfPageOf.get(n)!)!]))
    return { ...(await pptxToIndex(bytes, { visual })), visionPages: risky, renderProblem: null }
  }

  /** R-ING-07: render (or reuse) page images, transcribe in batches of four. */
  private async vision(file: string, bytes: Buffer, id: string, numbers: number[]): Promise<Map<number, string>> {
    const router = this.router()
    if (!router) throw new TaskError({ kind: 'no_route', task: 'pdf_vision' })
    const total = numbers.length
    this.set(file, { state: 'vision', progress: { done: 0, total } })
    const transcripts = new Map<number, string>()
    for (let i = 0; i < numbers.length; i += VISION_BATCH) {
      const batch = numbers.slice(i, i + VISION_BATCH)
      const images = new Map<number, Buffer>()
      const missing: number[] = []
      for (const n of batch) {
        const cached = await readFile(join(this.deps.root, cachePath(id, `${PAGE_IMAGE_DIR}/p-${n}.png`))).catch(() => null)
        if (cached) images.set(n, cached)
        else missing.push(n)
      }
      if (missing.length) {
        const rendered = await renderPages(bytes, missing, 2, this.job?.controller.signal)
        const writes: FileChange[] = []
        for (const [n, png] of rendered) {
          images.set(n, png)
          writes.push({ path: cachePath(id, `${PAGE_IMAGE_DIR}/p-${n}.png`), content: png })
        }
        if (writes.length) await this.deps.writer.commit(writes, { actor: 'system', reason: `render pages ${file}` })
      }
      // A page that could not be rendered is named here, instead of failing later on a missing image.
      const lacking = batch.filter((n) => !images.has(n))
      if (lacking.length) throw new TaskError({ kind: 'unreadable', message: `Page ${lacking.join(', ')} of ${basename(file)} could not be rendered` })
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

  /** R-ING-08 / R-KICK-05: section summaries, plus the cold-start plan when a short document is seen whole. */
  private async summarize(
    meta: RawCacheMeta,
    text: string,
    needsKickoff: boolean
  ): Promise<{ sections: Section[]; kickoff: FrameworkOutput | null }> {
    const fallback = (s: Section) => text.slice(s.start, s.end).replace(/\s+/g, ' ').trim().slice(0, SUMMARY_FALLBACK_CHARS)
    const withSummaries = (summaries: Map<string, string>) => meta.sections.map((s) => ({ ...s, summary: summaries.get(s.id) || fallback(s) }))
    const router = this.router()
    if (!router) return { sections: withSummaries(new Map()), kickoff: null }
    if (needsKickoff && text.length <= SHORT_DOC_CHARS) {
      try {
        const out = await extractShortDoc(this.deps.root, router, meta, text, (await this.deps.notes?.(meta, this.job?.controller.signal)) ?? '')
        return {
          sections: withSummaries(new Map(out.summaries.map((s) => [s.id, s.summary.trim()]))),
          kickoff: { concepts: out.concepts }
        }
      } catch (e) {
        // A cancelled ingest stops here; only a failed call falls back to the two separate ones.
        if (this.job?.controller.signal.aborted) throw e
        // The two separate calls below still produce a complete ingest.
        this.deps.logger?.log('error.caught', { where: 'ingest.short_doc', problem: toTaskProblem(e) })
      }
    }
    let summaries = new Map<string, string>()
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
      if (this.job?.controller.signal.aborted) throw e
      this.deps.logger?.log('error.caught', { where: 'ingest.summaries', problem: toTaskProblem(e) })
    }
    return { sections: withSummaries(summaries), kickoff: null }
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

