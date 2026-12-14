// @vitest-environment node
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { InternalWrites, sha256 } from '../../src/main/fs/internal-writes'
import { Writer } from '../../src/main/fs/writer'
import { cacheIdFor } from '../../src/main/ingest/cache'
import { readJudgements } from '../../src/main/sources/judgements'
import { Downloads } from '../../src/main/browser/session'
import { withProvenance } from '../../src/main/ingest/html'
import { eventually, tempDir } from './helpers'
import { it, expect, describe } from 'vitest'
import { bounds, webUrl } from '../../src/shared/browser'
import { fetchDocument, readLimited } from '../../src/main/browser/l1'
import { pendingName, routeDownload } from '../../src/main/browser/session'
import { clean, eventRefs, report } from '../../src/main/observability/diagnostic'
import { htmlToMarkdown } from '../../src/main/ingest/html'
import { documentExtension } from '../../src/main/ingest/detect'
import { makeDocx } from '../fixtures/make-docx'
import { makePdf, textPage } from '../fixtures/make-pdf'
import { makePptx } from '../fixtures/make-pptx'
import { makeXlsx } from '../fixtures/make-xlsx'
import type { LogEvent } from '../../src/shared/schema'

describe('guest', () => {
  it('[R-BRW-01] limits top-level destinations and clamps native rectangles', () => {
    expect(webUrl('https://example.org')).toBe('https://example.org/')
    for (const s of ['file:///private', 'javascript:void(0)', 'data:text/html,a', 'https://u:p@example.org']) expect(webUrl(s)).toBeNull()
    expect(bounds({ x: 10, y: 15, width: 80, height: 90 }, 100, 120, 2)).toEqual({ x: 20, y: 30, width: 80, height: 90 })
    expect(bounds({ x: 0, y: 0, width: 0, height: 0 }, 100, 120, 1).width).toBe(0)
  })
  it('[R-BRW-02] pins the path to the originating project and separates incomplete files', () => {
    for (const root of ['/a', '/b']) {
      expect(routeDownload(root, false, 'a.pdf')).toBeNull()
      const download = routeDownload(root, true, '../test.pdf')!
      expect(download.pending.startsWith(root + '/.workbench/download-')).toBe(true)
      expect(download.temp.endsWith('test.pdf.part')).toBe(true)
    }
    expect(routeDownload(undefined, true, 'a.pdf')).toBeNull()
  })
  it('[R-ING-23] a page captured in the browser is saved with its origin recorded for the source ledger, then queued once', async () => {
    const { dir, cleanup } = await tempDir()
    try {
      const writer = new Writer(dir, new InternalWrites())
      const ingested: string[] = []
      const ws = { writer }
      const downloads = new Downloads({ workspace: () => ws, manager: { current: ws }, learning: () => ({ ingest: (p: string) => ingested.push(p) }) } as never)
      const bytes = Buffer.from(withProvenance('hello', { source_url: 'https://a.example/p', title: 'P', retrieved_at: '2026-12-13T09:00:00.000Z' }))
      await downloads.save(dir, 'p.md', bytes, 'https://a.example/p')
      expect(ingested).toEqual(['raw/p.md'])
      expect((await readFile(join(dir, 'raw/p.md'), 'utf-8')).startsWith('---\nsource_url: https://a.example/p')).toBe(true)
      expect((await readJudgements(dir)).items[cacheIdFor(sha256(bytes))]).toMatchObject({ origin_url: 'https://a.example/p' })
    } finally {
      await cleanup()
    }
  })
  it('[R-BRW-02] a finished download remembers its address, a restart finishes it with that address and sweeps what never completed', async () => {
    const { dir, cleanup } = await tempDir()
    try {
      await mkdir(join(dir, '.workbench'), { recursive: true })
      const writer = new Writer(dir, new InternalWrites())
      const ws = { writer, root: dir }
      const downloads = new Downloads({ workspace: () => ws, manager: { current: ws }, learning: () => ({ ingest: () => {} }) } as never)
      let done: (e: unknown, state: string) => void = () => {}
      let savePath = ''
      const item = { getFilename: () => 'p.md', getURL: () => 'https://a.example/p.md', setSavePath: (p: string) => void (savePath = p), once: (_: string, f: typeof done) => void (done = f) }
      const notes: boolean[] = []
      downloads.accept(item as never, dir, true, (ok) => notes.push(ok))
      await writeFile(savePath, 'hello')
      await eventually(async () => expect(await readFile(savePath.replace(/\.part$/, '.origin'), 'utf-8')).toBe('https://a.example/p.md'))
      done({}, 'completed')
      await eventually(() => expect(notes).toEqual([true]))
      const bytes = Buffer.from('hello')
      expect((await readJudgements(dir)).items[cacheIdFor(sha256(bytes))]).toMatchObject({ origin_url: 'https://a.example/p.md' })
      expect((await readdir(join(dir, '.workbench'))).filter((n) => n.startsWith('download-'))).toEqual([])
      // A crash left one finished download (with its address) and one that never completed.
      const id = '0123456789abcdef0123456789abcdef0123'
      await writeFile(join(dir, '.workbench', `download-${id}-q.md`), 'recovered')
      await writeFile(join(dir, '.workbench', `download-${id}-q.md.origin`), 'https://b.example/q.md')
      await writeFile(join(dir, '.workbench', `download-fedcba9876543210fedcba9876543210fedc-z.pdf.part`), 'half')
      await downloads.resume(dir)
      expect((await readdir(join(dir, '.workbench'))).filter((n) => n.startsWith('download-'))).toEqual([])
      expect((await readJudgements(dir)).items[cacheIdFor(sha256(Buffer.from('recovered')))]).toMatchObject({ origin_url: 'https://b.example/q.md' })
    } finally {
      await cleanup()
    }
  })
  it('[R-BRW-02] a finished download gets its own name back from the pending file name', () => {
    const route = routeDownload('/ws', true, 'paper.pdf')!
    expect(pendingName(route.pending.split('/').pop()!)).toBe('paper.pdf')
    expect(pendingName('download-0123456789abcdef0123456789abcdef0123-.hidden.md')).toBe('.hidden.md')
  })
  it('[R-BRW-02] names a fetched link after its bytes, so Office files are not stored as HTML', async () => {
    expect(await documentExtension(await makeDocx([{ text: 'x' }]))).toBe('.docx')
    expect(await documentExtension(await makeXlsx([{ name: 'S', cells: { A1: { v: 'x' } } }]))).toBe('.xlsx')
    expect(await documentExtension(await makePptx([{ objects: [{ type: 'text', text: 'x' }] }]))).toBe('.pptx')
    expect(await documentExtension(Buffer.from(makePdf([textPage('Hello')])))).toBe('.pdf')
    expect(await documentExtension(Buffer.from('<html><body>hi</body></html>'))).toBe('.html')
    expect(await documentExtension(Buffer.from('PK\u0003\u0004 not really a zip'))).toBe('.html')
  })
  it('[R-BRW-02] a document over the size limit is abandoned mid-stream instead of being read into memory', async () => {
    let pulled = 0
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++
        c.enqueue(new Uint8Array(1024))
      }
    })
    await expect(readLimited(new Response(body), 4096)).rejects.toThrow('too large')
    expect(pulled).toBeLessThan(10)
    await expect(readLimited(new Response('x', { headers: { 'content-length': '999999' } }), 4096)).rejects.toThrow('too large')
    const guest = { session: { fetch: async () => new Response('<html>hi</html>') } } as never
    expect((await fetchDocument(guest, 'https://a.example/', 4096)).extension).toBe('.html')
  })
  it('[R-BRW-03] extracts readable text from a local document', () => {
    const d = htmlToMarkdown('<html><head><title>Light</title></head><body><article><p>Visible light</p></article></body></html>', 'doc')
    expect(d.markdown).toContain('Visible light')
  })
})
const at = Date.parse('2026-12-12T00:00:00Z')
const event = (delta: number, event: string, payload: Record<string, unknown> = {}): LogEvent => ({
  event,
  ts: new Date(at + delta).toISOString(),
  actor: 'user',
  workspace: 'test',
  trace_id: 'tr_1',
  payload
})
const events = [
  event(-10001, 'outside'),
  event(-10000, 'context.assembled'),
  event(0, 'human.feedback', { at: new Date(at).toISOString(), text: 'Try again', tag: 'slow', anchor_trace_id: 'tr_1' }),
  event(10000, 'llm.call', { usage: { input_tokens: 100, cache_read_tokens: 25 }, duration_ms: 180, full_prompt: 'excluded', raw_output: 'excluded' })
]
it('[R-FB-01] includes both edges across UTC midnight, excluding the pin', () => {
  expect(eventRefs(events, at).map((e) => e.event)).toEqual(['context.assembled', 'llm.call'])
  expect(report(events, at + 9000)).toContain('Incomplete event window')
})
it('[R-FB-02] exports deterministic redacted metrics and the complete anchored trace', () => {
  const text = report(events, at + 10000)
  expect(text).toContain('"cache_hit": 0.25')
  expect(text).not.toContain('excluded')
  expect(text).toMatchSnapshot()
  expect(clean('https://a:b@example.org/doc?token=x#test')).toBe('https://example.org/doc')
  expect(clean('Cookie: topsecret')).not.toContain('topsecret')
  expect(report([], at, true)).toContain('暂无打点')
})
