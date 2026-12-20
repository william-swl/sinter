// @vitest-environment node
import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RawCacheMeta } from '../../../src/shared/schema'
import type { SessionView } from '../../../src/shared/workspace'
import { readConceptFiles } from '../../../src/main/fs/concepts'
import { InternalWrites, sha256 } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { BlindSpotStreamFilter, parseBlindSpots } from '../../../src/main/learning/blind-spots'
import { cacheSummary, sessionCacheStats } from '../../../src/main/learning/cache-stats'
import { candidateCount, routeCandidates } from '../../../src/main/learning/context'
import { LearningEngine, SESSION_CONTEXT_DIR, type EngineNotice } from '../../../src/main/learning/engine'
import { parseSession, serializeSession } from '../../../src/main/learning/session-file'
import type { Logger } from '../../../src/main/observability/logger'
import { conceptText, eventually, fakeRouter, tempDir, writeFiles, type Script } from '../helpers'

const meta = (id: string, source: string, sections: [string, string, number, number][]): RawCacheMeta => ({
  id,
  source,
  aliases: [],
  sha256: id,
  kind: 'pdf',
  mode: 'text',
  title: `Doc ${id}`,
  vision_pages: [],
  page_routes: [],
  chunks: [],
  parser_version: 1,
  kickoff_done: true,
  created_at: '2026-12-12T00:00:00Z',
  sections: sections.map(([sid, title, start, end]) => ({ id: sid, title, start, end, summary: `about ${title}` }))
})

describe('cache statistics', () => {
  const file = (messages: object[]) => ({
    meta: { id: 's', title: 'T', concept_id: null, question_id: null, parent_session_id: null, created_at: '', summary: '', summary_final: false, summary_upto: null },
    messages: messages as never
  })
  it('[R-OBS-08] the workspace summary adds sessions and background calls, saves nine tenths of every cache read, and has no hit rate before any prompt', () => {
    const session = { id: 's', title: 'T', turns: 2, input: 400, cacheRead: 200, last: 0.5, unrecorded: 0 }
    expect(cacheSummary([session], [{ task: 'raw_router', calls: 3, input: 600, cacheRead: 600 }])).toEqual({ input: 1000, cacheRead: 800, savedTokens: 720, hitRate: 0.8, turns: 5 })
    expect(cacheSummary([], [])).toEqual({ input: 0, cacheRead: 0, savedTokens: 0, hitRate: null, turns: 0 })
  })
  it('[R-OBS-08] a hit rate never passes 100 %, and a reply that counted no prompt has none', () => {
    const stats = sessionCacheStats(
      file([
        { id: '1', role: 'assistant', text: 'a', at: '', usage: { input: 100, cacheRead: 150, cacheCreation: 0 } },
        { id: '2', role: 'assistant', text: 'b', at: '', usage: { input: 0, cacheRead: 0, cacheCreation: 0 } }
      ])
    )
    expect(stats.last).toBeNull()
    expect(sessionCacheStats(file([{ id: '1', role: 'assistant', text: 'a', at: '', usage: { input: 100, cacheRead: 150, cacheCreation: 0 } }])).last).toBe(1)
    expect(cacheSummary([{ id: 's', title: 'T', turns: 1, input: 100, cacheRead: 150, last: 1, unrecorded: 0 }], []).hitRate).toBe(1)
  })
  it('[R-OBS-08] weighs turns by tokens, skips failed replies and counts unrecorded ones apart', () => {
    const stats = sessionCacheStats(
      file([
        { id: '1', role: 'user', text: 'q', at: '' },
        { id: '2', role: 'assistant', text: 'old', at: '' },
        { id: '3', role: 'assistant', text: 'a', at: '', usage: { input: 100, cacheRead: 0, cacheCreation: 100 } },
        { id: '4', role: 'assistant', text: 'b', at: '', usage: { input: 300, cacheRead: 200, cacheCreation: 0 } },
        { id: '5', role: 'assistant', text: '', at: '', error: { kind: 'cancelled' }, usage: { input: 9, cacheRead: 9, cacheCreation: 0 } }
      ])
    )
    expect(stats).toMatchObject({ turns: 2, input: 400, cacheRead: 200, unrecorded: 1 })
    expect(stats.last).toBeCloseTo(2 / 3)
    expect(sessionCacheStats(file([]))).toMatchObject({ turns: 0, last: null })
  })
})

describe('blind spots and session files', () => {
  it('[R-CTX-06] strips the block, keeps at most three non-empty strings, tolerates garbage', () => {
    expect(parseBlindSpots('Answer.\n<blind_spots>["A?", "", "B?", "C?", "D?"]</blind_spots>')).toEqual({
      text: 'Answer.',
      bubbles: ['A?', 'B?', 'C?']
    })
    expect(parseBlindSpots('Answer.<blind_spots>not json</blind_spots>')).toEqual({ text: 'Answer.', bubbles: [] })
    expect(parseBlindSpots('No block.')).toEqual({ text: 'No block.', bubbles: [] })
    expect(parseBlindSpots('Cut off <blind_spots>["A?"')).toEqual({ text: 'Cut off', bubbles: [] })
  })

  it('[R-CTX-06] the stream filter stops forwarding at the block, even when split across chunks', () => {
    const f = new BlindSpotStreamFilter()
    const out = ['Hello ', 'world <bli', 'nd_spots>["x"]', '</blind_spots>'].map((d) => f.push(d))
    expect(out.join('')).toBe('Hello world ')
    const g = new BlindSpotStreamFilter()
    expect(['a < b', ' ok'].map((d) => g.push(d)).join('')).toBe('a < b ok')
  })

  it('[R-CTX-07] session files round-trip, including multi-line text and metadata', () => {
    const file = {
      meta: {
        id: 'sess_1',
        title: 'Why KiH?',
        concept_id: 'c_02',
        question_id: 'q_1',
        parent_session_id: null,
        created_at: '2026-12-12T00:00:00.000Z',
        summary: '',
        summary_final: false,
        summary_upto: null
      },
      messages: [
        { id: 'm1', role: 'user' as const, text: 'Line one\n\nLine two with ### hashes', at: 't1' },
        {
          id: 'm2',
          role: 'assistant' as const,
          text: 'Reply',
          at: 't2',
          model: 'opus',
          bubbles: ['Next?'],
          queued: [0],
          cacheHit: 0.84,
          citations: [{ raw: '[^raw/a.pdf#p1_chunk1]', source: 'raw/a.pdf', chunkId: 'p1_chunk1', page: 1, status: 'valid' as const }]
        },
        { id: 'm3', role: 'assistant' as const, text: 'Partial', at: 't3', error: { kind: 'circuit_open' as const } }
      ]
    }
    const text = serializeSession(file)
    expect(text).toContain('### user\n<!-- sinter: {"id":"m1","at":"t1"} -->\nLine one')
    expect(parseSession(text)).toEqual(file)
  })

  it('[R-CTX-04] a message that quotes the file format inside a code block is not split into two messages', () => {
    const quoted = 'The format looks like:\n```md\n### user\n<!-- sinter: {"id":"fake","at":"t"} -->\nhello\n```\nDone.'
    const file = { meta: { id: 's1', title: 't', concept_id: null, question_id: null, parent_session_id: null, created_at: 'x', summary: '', summary_final: false, summary_upto: null }, messages: [{ id: 'm1', role: 'assistant' as const, text: quoted, at: 't1' }, { id: 'm2', role: 'user' as const, text: 'next', at: 't2' }] }
    const back = parseSession(serializeSession(file))
    expect(back.messages.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(back.messages[0]!.text).toBe(quoted)
  })

  it('[R-CTX-04] an unclosed code block is closed on saving, so a fence in the next message is not taken for its end', () => {
    const open = 'Example:\n```md\n### user\n<!-- sinter: {"id":"fake","at":"t"} -->\nhello'
    const file = { meta: { id: 's1', title: 't', concept_id: null, question_id: null, parent_session_id: null, created_at: 'x', summary: '', summary_final: false, summary_upto: null }, messages: [{ id: 'm1', role: 'assistant' as const, text: open, at: 't1' }, { id: 'm2', role: 'user' as const, text: 'see\n```\ncode\n```', at: 't2' }] }
    const back = parseSession(serializeSession(file))
    expect(back.messages.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(back.messages[1]!.text).toBe('see\n```\ncode\n```')
  })

  it('[R-CTX-03] when there are more than 200 candidates the linked documents share the list evenly instead of the first one filling it, and the cut is counted', () => {
    const big = Array.from({ length: 250 }, (_, i) => [`s${i}`, `T${i}`, 0, 1] as [string, string, number, number])
    const linkedA = meta('a', 'raw/a.pdf', big)
    const linkedB = meta('b', 'raw/b.pdf', big)
    const c = routeCandidates([linkedA, linkedB], ['raw/a.pdf', 'raw/b.pdf'])
    expect(c).toHaveLength(200)
    expect(c.filter((x) => x.meta.id === 'a')).toHaveLength(100)
    expect(c.filter((x) => x.meta.id === 'b')).toHaveLength(100)
    expect(c.slice(0, 4).map((x) => `${x.meta.id}:${x.chunk.id}`)).toEqual(['a:s0', 'b:s0', 'a:s1', 'b:s1'])
    expect(candidateCount([linkedA, linkedB])).toBe(500)
  })

  it('[R-CTX-03] candidates prefer documents linked to the concept and cap at 200', () => {
    const many = Array.from({ length: 250 }, (_, i) => [`s${i}`, `T${i}`, 0, 1] as [string, string, number, number])
    const a = meta('a', 'raw/a.pdf', many)
    const b = meta('b', 'raw/b.pdf', [['s1', 'B1', 0, 1]])
    const c = routeCandidates([a, b], ['raw/b.pdf'])
    expect(c).toHaveLength(200)
    expect(c[0]!.meta.id).toBe('b')
  })
})

describe('learning engine', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let sessions: SessionView[]
  let deltas: string[]
  let notices: EngineNotice[]
  let logs: { event: string; payload: Record<string, unknown> }[]

  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    sessions = []
    deltas = []
    notices = []
    logs = []
    const docA = 'A'.repeat(5000) + 'TAIL-A'
    await writeFiles(dir, {
      'INDEX.md': '# INDEX\n\n- **KiH** · blind_spot · [[kih]]\n',
      'concepts/kih.md': conceptText({ id: 'c_02', title: 'KiH', status: 'blind_spot', extra: 'related_raw: [raw/a.pdf]\n' }, 'body\n'),
      '.workbench/raw_cache/a/meta.json': JSON.stringify(
        meta('a', 'raw/a.pdf', [
          ['s1', 'Heavy chains', 0, 5006],
          ['s2', 'Light chains', 0, 10]
        ])
      ),
      '.workbench/raw_cache/a/text.md': docA,
      '.workbench/raw_cache/b/meta.json': JSON.stringify(meta('b', 'raw/b.pdf', [['s1', 'Unrelated', 0, 5]])),
      '.workbench/raw_cache/b/text.md': 'BBBBB'
    })
  })
  const engines = new Set<LearningEngine>()
  afterEach(async () => {
    for (const e of engines) await e.dispose()
    engines.clear()
    await cleanup()
  })

  const logger: Logger = { log: (event, payload = {}) => (logs.push({ event, payload }), {} as never), flush: async () => {} }

  async function engine(scripts: Partial<Record<string, Script>> = {}) {
    const defaults: Record<string, Script> = {
      raw_router: () =>
        JSON.stringify({
          picks: [
            { cache_id: 'a', section_id: 's1' },
            { cache_id: 'zzz', section_id: 's9' },
            { cache_id: 'a', section_id: 's1' }
          ]
        }),
      chat_primary: () => 'KiH pairs heavy chains.\n<blind_spots>["What about light chains?", "Why T366W?"]</blind_spots>',
      queue_resolver: () => JSON.stringify({ results: [] }),
      session_summarizer: () => JSON.stringify({ summary: 'Parent summary text.' }),
      wiki_compiler: () => JSON.stringify({ body: 'Compiled body.' })
    }
    const { router, calls, config } = fakeRouter({ ...defaults, ...scripts } as never, { compile_debounce_ms: 20 })
    const e = new LearningEngine({
      root: dir,
      writer: new Writer(dir, new InternalWrites()),
      config,
      logger,
      router: () => router,
      now: () => new Date('2026-12-12T09:00:00Z'),
      events: {
        queue: () => {},
        ingest: () => {},
        session: (v) => sessions.push(v),
        delta: (d) => deltas.push(d.delta),
        compiler: () => {},
        notice: (n) => notices.push(n),
        indexed: () => {}
      }
    })
    engines.add(e)
    await e.init()
    return { e, calls }
  }

  it('[R-COMP-02] drains debounced conclusions before workspace cleanup', async () => {
    const { e, calls } = await engine()
    e.compiler.request({ sessionId: 'sess_a', conceptId: 'c_02', conclusions: [{ questionId: 'q_1', question: 'Why?', answer: 'Because.' }] })
    await e.dispose()
    engines.delete(e)
    expect(calls.some((c) => c.taskType === 'wiki_compiler')).toBe(true)
    expect(await readFile(join(dir, 'concepts/kih.md'), 'utf8')).toContain('Compiled body.')
  })

  it('[R-FW-08] refreshing the framework updates it from the newest source, and failure or no source is reported, not thrown', async () => {
    const { e, calls } = await engine({ wiki_compiler: () => JSON.stringify({ concepts: [{ title: 'Heavy chain pairing', parent: 'KiH', summary: 's', role: 'concept', question: 'Why pair heavy chains?' }] }) })
    expect(await e.refreshFramework()).toBe('done')
    expect(String(calls.at(-1)!.messages[0]!.content)).toContain('Document: Doc b')
    expect((await readConceptFiles(dir)).concepts.find((c) => c.slug === 'heavy-chain-pairing')).toMatchObject({ parent_id: 'c_02', role: 'concept' })
    expect(e.queue.all().map((q) => q.question)).toEqual(['Why pair heavy chains?'])
    const broken = await engine({ wiki_compiler: () => 'not json' })
    expect(await broken.e.refreshFramework()).toBe('failed')
    expect(logs.some((l) => l.event === 'error.caught' && l.payload.where === 'framework.refresh')).toBe(true)
    await rm(join(dir, '.workbench/raw_cache'), { recursive: true })
    expect(await e.refreshFramework()).toBe('no_source')
  })

  it('[R-FW-07] two framework updates at once run one after the other', async () => {
    let active = 0
    let most = 0
    const { e } = await engine({
      wiki_compiler: async () => {
        most = Math.max(most, ++active)
        await new Promise((r) => setTimeout(r, 40))
        active--
        return JSON.stringify({ concepts: [{ title: 'Heavy chain pairing', parent: 'KiH', summary: 's' }] })
      }
    })
    expect(await Promise.all([e.refreshFramework(), e.refreshFramework()])).toEqual(['done', 'done'])
    expect(most).toBe(1)
  })

  it('[R-CTX-01] starts an isolated session with INDEX, routed excerpts and a logged assembly', async () => {
    const { e, calls } = await engine()
    const { item } = await e.queue.add({ question: 'Why does KiH need CrossMab?', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)

    expect(view).toMatchObject({
      title: 'Why does KiH need CrossMab?',
      conceptId: 'c_02',
      questionId: item.id,
      messages: [],
      context: { parentSummary: 'none' }
    })
    const ctx = JSON.parse(await readFile(join(dir, SESSION_CONTEXT_DIR, `${view.id}.json`), 'utf-8'))
    const system: string = ctx.system
    expect(system.indexOf('You are Sinter')).toBe(0)
    expect(system.indexOf('# Workspace outline')).toBeLessThan(system.indexOf('# Source excerpts'))
    expect(system).not.toContain('# Parent session summary')
    expect(system).toContain('## Doc a › Heavy chains (raw/a.pdf)')
    expect(e.queue.get(item.id)).toMatchObject({ status: 'exploring', session_id: view.id })
    const routing = calls.find((c) => c.taskType === 'raw_router')!
    expect(String(routing.messages[0]!.content).indexOf('Chunks:')).toBeLessThan(String(routing.messages[0]!.content).indexOf('Question:'))
    expect(String(routing.messages[0]!.content).indexOf('cache_id=a')).toBeLessThan(String(routing.messages[0]!.content).indexOf('cache_id=b'))
    expect(logs.find((l) => l.event === 'context.assembled')!.payload).toMatchObject({
      parent_summary: 'none',
      routed: [{ cache_id: 'a', section_id: 's1', source: 'raw/a.pdf', title: 'Heavy chains', chars: 4000 }]
    })
  })

  it('[R-CTX-03] routes a chunk id, injects only that chunk and keeps its readable anchor', async () => {
    const chunkBody = 'CHUNK-TEXT-WITH-UNIQUE-MARKER'
    const rawBytes = 'PDF-CONTENT'
    const base = meta('c', 'raw/c.pdf', [['s1', 'Chunked', 0, chunkBody.length]])
    await writeFiles(dir, {
      'raw/c.pdf': rawBytes,
      '.workbench/raw_cache/c/meta.json': JSON.stringify({
        ...base,
        sha256: sha256(rawBytes),
        chunks: [{ id: 'p1_chunk1', section_id: 's1', page: 1, start: 0, end: chunkBody.length, kind: 'paragraph', fingerprint: sha256(chunkBody).slice(0, 16) }]
      }),
      '.workbench/raw_cache/c/text.md': chunkBody
    })
    const { e } = await engine({
      raw_router: () => JSON.stringify({ picks: [{ cache_id: 'c', chunk_id: 'p1_chunk1' }] }),
      chat_primary: () => `Answer [^raw/c.pdf#p1_chunk1].\n<blind_spots>[]</blind_spots>`
    })
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    expect(view.context.routed[0]).toMatchObject({
      cacheId: 'c',
      sectionId: 's1',
      chunkId: 'p1_chunk1',
      page: 1,
      anchor: '[^raw/c.pdf#p1_chunk1]',
      chars: chunkBody.length
    })
    const system = JSON.parse(await readFile(join(dir, SESSION_CONTEXT_DIR, `${view.id}.json`), 'utf-8')).system as string
    expect(system).toContain('## Doc c › Chunked (raw/c.pdf) [^raw/c.pdf#p1_chunk1]')
    expect(system).toContain(chunkBody)
    expect(logs.find((l) => l.event === 'context.assembled')!.payload).toMatchObject({
      routed: [{ cache_id: 'c', section_id: 's1', chunk_id: 'p1_chunk1', page: 1, anchor: '[^raw/c.pdf#p1_chunk1]' }]
    })
    await e.send(view.id, 'Why?')
    expect(sessions.at(-1)!.messages.at(-1)!.citations).toEqual([
      { raw: '[^raw/c.pdf#p1_chunk1]', source: 'raw/c.pdf', chunkId: 'p1_chunk1', page: 1, status: 'valid' }
    ])
  })

  it('[R-CTX-03] keeps at most two known sections and 4000 characters each', async () => {
    const { e } = await engine({
      raw_router: () =>
        JSON.stringify({
          picks: [
            { cache_id: 'a', section_id: 's1' },
            { cache_id: 'a', section_id: 's2' },
            { cache_id: 'b', section_id: 's1' }
          ]
        })
    })
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    expect(view.context.routed.map((r) => `${r.cacheId}/${r.sectionId}`)).toEqual(['a/s1', 'a/s2'])
    const system = JSON.parse(await readFile(join(dir, SESSION_CONTEXT_DIR, `${view.id}.json`), 'utf-8')).system as string
    expect(system).not.toContain('TAIL-A')
  })

  it('[R-CTX-09] two starts at the same moment share one session and one routing', async () => {
    const { e, calls } = await engine()
    const { item } = await e.queue.add({ question: 'Why does KiH need CrossMab?', source: 'kickoff', parent_concept_id: 'c_02' })
    const [a, b] = await Promise.all([e.startFromQuestion(item.id), e.startFromQuestion(item.id)])
    expect(a.id).toBe(b.id)
    expect(calls.filter((c) => c.taskType === 'raw_router')).toHaveLength(1)
    expect(await readdir(join(dir, 'sessions'))).toEqual([`${a.id}.md`])

    const again = await e.startFromQuestion(item.id)
    expect(again.id).toBe(a.id)
    expect(calls.filter((c) => c.taskType === 'raw_router')).toHaveLength(1)
  })

  it('[R-CTX-09] a second start while the first is still routing waits for it', async () => {
    let entered!: () => void
    let release!: () => void
    const routing = new Promise<void>((r) => (entered = r))
    const gate = new Promise<void>((r) => (release = r))
    const { e, calls } = await engine({
      raw_router: async () => {
        entered()
        await gate
        return JSON.stringify({ picks: [{ cache_id: 'a', section_id: 's1' }] })
      }
    })
    const { item } = await e.queue.add({ question: 'Why does KiH need CrossMab?', source: 'kickoff', parent_concept_id: 'c_02' })
    const first = e.startFromQuestion(item.id)
    await routing
    const second = e.startFromQuestion(item.id)
    release()
    const [a, b] = await Promise.all([first, second])
    expect(a.id).toBe(b.id)
    expect(calls.filter((c) => c.taskType === 'raw_router')).toHaveLength(1)
    expect(logs.filter((l) => l.event === 'context.assembled')).toHaveLength(1)
    expect(await readdir(join(dir, 'sessions'))).toEqual([`${a.id}.md`])
    expect(e.queue.get(item.id)!.session_id).toBe(a.id)
  })

  it('[R-CTX-09] a start that failed can be started again', async () => {
    let fail = true
    const { e, calls } = await engine({
      raw_router: () => {
        if (fail) throw new Error('router down')
        return JSON.stringify({ picks: [] })
      }
    })
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    await expect(e.startFromQuestion(item.id)).rejects.toThrow('router down')
    expect(e.queue.get(item.id)).toMatchObject({ status: 'exploring', session_id: null })
    fail = false
    const view = await e.startFromQuestion(item.id)
    expect(view.messages).toEqual([])
    expect(calls.filter((c) => c.taskType === 'raw_router')).toHaveLength(2)
  })

  it('[R-CTX-03] picks the only matching chunk locally, without calling the model', async () => {
    const body = 'The T366W mutation stabilizes the CH3 interface.'
    await writeFiles(dir, {
      'raw/c.pdf': 'PDF-CONTENT',
      '.workbench/raw_cache/c/meta.json': JSON.stringify({
        ...meta('c', 'raw/c.pdf', [['s1', 'Interface', 0, body.length]]),
        sha256: sha256('PDF-CONTENT'),
        chunks: [{ id: 'p1_chunk1', section_id: 's1', page: 1, start: 0, end: body.length, kind: 'paragraph', fingerprint: sha256(body).slice(0, 16) }]
      }),
      '.workbench/raw_cache/c/text.md': body
    })
    const { e, calls } = await engine({
      raw_router: () => {
        throw new Error('the router must not be called')
      }
    })
    const { item } = await e.queue.add({ question: 'What does the T366W mutation stabilize?', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    expect(calls.filter((c) => c.taskType === 'raw_router')).toHaveLength(0)
    expect(view.context.routed).toEqual([expect.objectContaining({ cacheId: 'c', chunkId: 'p1_chunk1', anchor: '[^raw/c.pdf#p1_chunk1]', chars: body.length })])
    const system = JSON.parse(await readFile(join(dir, SESSION_CONTEXT_DIR, `${view.id}.json`), 'utf-8')).system as string
    expect(system).toContain(body)
    expect(logs.find((l) => l.event === 'context.assembled')!.payload).toMatchObject({ route: 'local' })
  })

  it('[R-CTX-03] asks the model when several chunks match, when none match and when the only match does not fit', async () => {
    const { e, calls } = await engine({ raw_router: () => JSON.stringify({ picks: [] }) })
    const ambiguous = (await e.queue.add({ question: 'What about the chains?', source: 'kickoff', parent_concept_id: 'c_02' })).item
    await e.startFromQuestion(ambiguous.id)
    const unrelated = (await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })).item
    await e.startFromQuestion(unrelated.id)
    // The only section mentioning "Heavy" is 5006 characters long, so it cannot be injected whole.
    const tooLong = (await e.queue.add({ question: 'Heavy?', source: 'kickoff', parent_concept_id: 'c_02' })).item
    await e.startFromQuestion(tooLong.id)
    expect(calls.filter((c) => c.taskType === 'raw_router')).toHaveLength(3)
    expect(logs.filter((l) => l.event === 'context.assembled').map((l) => l.payload.route)).toEqual(['model', 'model', 'model'])
  })

  it('[R-CTX-03] no cached material means no routing call at all', async () => {
    await rm(join(dir, '.workbench/raw_cache'), { recursive: true, force: true })
    const { e, calls } = await engine()
    const { item } = await e.queue.add({ question: 'Anything?', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    expect(calls.filter((c) => c.taskType === 'raw_router')).toHaveLength(0)
    expect(view.context.routed).toEqual([])
    expect(logs.find((l) => l.event === 'context.assembled')!.payload).toMatchObject({ route: 'none' })
  })

  it('[R-KICK-05] tail evidence of a long document is still retrievable', async () => {
    const head = 'B'.repeat(12000)
    const tail = 'The T366W mutation stabilizes the CH3 interface.'
    const text = `${head}\n\n${tail}`
    await writeFiles(dir, {
      'raw/c.pdf': 'PDF-CONTENT',
      '.workbench/raw_cache/c/meta.json': JSON.stringify({
        ...meta('c', 'raw/c.pdf', [['s1', 'Results', 0, text.length]]),
        sha256: sha256('PDF-CONTENT'),
        chunks: [
          { id: 'p1_chunk1', section_id: 's1', page: 1, start: 0, end: head.length, kind: 'paragraph', fingerprint: sha256(head).slice(0, 16) },
          { id: 'p16_chunk1', section_id: 's1', page: 16, start: head.length + 2, end: text.length, kind: 'paragraph', fingerprint: sha256(tail).slice(0, 16) }
        ]
      }),
      '.workbench/raw_cache/c/text.md': text
    })
    const { e, calls } = await engine({
      raw_router: () => {
        throw new Error('the router must not be called')
      }
    })
    const { item } = await e.queue.add({ question: 'What does the T366W mutation stabilize?', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    expect(calls.filter((c) => c.taskType === 'raw_router')).toHaveLength(0)
    expect(view.context.routed.map((r) => [r.chunkId, r.anchor])).toEqual([['p16_chunk1', '[^raw/c.pdf#p16_chunk1]']])
    const system = JSON.parse(await readFile(join(dir, SESSION_CONTEXT_DIR, `${view.id}.json`), 'utf-8')).system as string
    expect(system).toContain(tail)
    expect(system).not.toContain('BBBB')
  })

  it('[R-Q-06] starting a question moves its blind-spot concept to exploring', async () => {
    const { e } = await engine()
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    await e.startFromQuestion(item.id)
    await e.settle()
    expect((await readConceptFiles(dir)).concepts[0]!.status).toBe('exploring')
  })

  it('[R-CTX-02] every turn reuses the stored system prompt verbatim', async () => {
    const { e, calls } = await engine()
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    await e.send(view.id, 'first')
    await e.send(view.id, 'second')
    const prompts = calls.filter((c) => c.taskType === 'chat_primary').map((c) => c.systemPrompt)
    expect(prompts).toHaveLength(2)
    expect(prompts[0]).toBe(prompts[1])
    expect(calls.filter((c) => c.taskType === 'chat_primary')[1]!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
  })

  it('[R-CTX-08] cancelling a reply keeps the partial text and marks the message stopped', async () => {
    const { e } = await engine({ chat_primary: () => new Promise<string>(() => {}) })
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    const reply = e.send(view.id, 'long answer')
    await eventually(async () => {
      expect((await e.view(view.id)).busy).toBe(true)
    })
    e.cancel(view.id)
    await reply
    const last = sessions.at(-1)!.messages.at(-1)!
    expect(last).toMatchObject({ role: 'assistant', text: '', error: { kind: 'cancelled' } })
    expect((await e.view(view.id)).busy).toBe(false)
  })

  it('[R-CTX-08] two sends at the same moment start one reply; the second is refused and the session is free again afterwards', async () => {
    const { e } = await engine({ chat_primary: () => new Promise<string>(() => {}) })
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    const first = e.send(view.id, 'one')
    const second = e.send(view.id, 'two')
    await expect(second).rejects.toThrow('already being generated')
    e.cancel(view.id)
    await first
    expect((await e.view(view.id)).busy).toBe(false)
  })

  it('[R-CTX-08] closing the workspace stops a reply that is still being generated instead of waiting for it', async () => {
    const { e } = await engine({ chat_primary: () => new Promise<string>(() => {}) })
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    const reply = e.send(view.id, 'long answer')
    await eventually(async () => {
      expect((await e.view(view.id)).busy).toBe(true)
    })
    await e.dispose()
    engines.delete(e)
    await reply
    expect(sessions.at(-1)!.messages.at(-1)).toMatchObject({ role: 'assistant', error: { kind: 'cancelled' } })
  })

  it('[R-OBS-08] every reply records its token counts, and the session statistics sum them by tokens', async () => {
    const { e } = await engine()
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    await e.send(view.id, 'one')
    await e.send(view.id, 'two')
    await e.settle()
    const stats = await e.cacheStats()
    expect(stats.sessions).toHaveLength(1)
    expect(stats.sessions[0]).toMatchObject({ id: view.id, turns: 2, input: 20, cacheRead: 16, last: 0.8, unrecorded: 0 })
    const raw = await readFile(join(dir, 'sessions', `${view.id}.md`), 'utf-8')
    expect(raw).toContain('"usage":{"input":10,"cacheRead":8,"cacheCreation":0}')
    // Background calls are counted by task since launch.
    expect(stats.background.find((b) => b.task === 'queue_resolver')).toMatchObject({ calls: 2 })
  })

  it('[R-CTX-08] a storage failure while finishing a reply never leaves the session stuck busy', async () => {
    const path = () => join(dir, 'sessions', `${id}.md`)
    let id = ''
    let saved = ''
    const { e } = await engine({
      chat_primary: async () => {
        if (!saved) {
          saved = await readFile(path(), 'utf-8')
          await rm(path())
        }
        return 'ok'
      }
    })
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    id = (await e.startFromQuestion(item.id)).id
    await expect(e.send(id, 'first')).rejects.toThrow()
    await writeFiles(dir, { [`sessions/${id}.md`]: saved })
    await expect(e.send(id, 'second')).resolves.not.toThrow()
  })

  it('[R-CTX-06] streams the reply without the blind-spot block and stores the bubbles', async () => {
    const { e } = await engine()
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    await e.send(view.id, 'Explain')
    expect(deltas.join('')).toBe('KiH pairs heavy chains.\n')
    const last = sessions.at(-1)!
    expect(last.busy).toBe(false)
    expect(last.messages.at(-1)).toMatchObject({
      role: 'assistant',
      text: 'KiH pairs heavy chains.',
      bubbles: ['What about light chains?', 'Why T366W?'],
      model: 'chat_primary-model',
      cacheHit: 0.8
    })
  })

  it('[R-Q-09] a question added by hand is trimmed, capped, deduplicated and tied to no session or concept', async () => {
    const { e, calls } = await engine()
    const first = await e.addQuestion('  How do knobs pair?  ')
    expect(first).toMatchObject({ question: 'How do knobs pair?', source: 'manual', status: 'open', parent_session_id: null, parent_concept_id: null })
    expect((await e.addQuestion('how do   knobs pair?')).id).toBe(first.id)
    expect(e.queue.all().filter((q) => q.source === 'manual')).toHaveLength(1)
    expect((await e.addQuestion('x'.repeat(600))).question).toHaveLength(500)
    await expect(e.addQuestion('   ')).rejects.toThrow('empty')
    expect(calls).toHaveLength(0)
  })

  it('[R-Q-10] only a question you typed yourself and have not explored can be reworded or deleted', async () => {
    const { e } = await engine()
    const mine = await e.addQuestion('How do knobs pair?')
    expect((await e.rewordQuestion(mine.id, '  How do knobs and holes pair?  ')).question).toBe('How do knobs and holes pair?')
    await expect(e.rewordQuestion(mine.id, '   ')).rejects.toThrow('empty')
    const other = await e.addQuestion('Something else?')
    await expect(e.rewordQuestion(other.id, 'how do knobs and holes pair?')).rejects.toThrow('already in the queue')
    await e.deleteQuestion(other.id)
    expect(e.queue.get(other.id)).toBeUndefined()
    // A question from anywhere else, or one already being explored, is archived instead.
    const kick = (await e.queue.add({ question: 'From the model?', source: 'kickoff', parent_concept_id: 'c_02' })).item
    await expect(e.rewordQuestion(kick.id, 'x')).rejects.toThrow('typed yourself')
    await expect(e.deleteQuestion(kick.id)).rejects.toThrow('typed yourself')
    await e.startFromQuestion(mine.id)
    await expect(e.deleteQuestion(mine.id)).rejects.toThrow('typed yourself')
    await expect(e.deleteQuestion('q_unknown')).rejects.toThrow('Unknown question')
  })

  it('[R-Q-11] a manual question can be bound to a concept, moved later, and then compiles and masters like any other', async () => {
    let target = ''
    const { e, calls } = await engine({
      queue_resolver: () => JSON.stringify({ results: [{ id: target, confidence: 0.95, draft_answer: 'Conclusion.' }] })
    })
    await expect(e.addQuestion('Where?', 'c_99')).rejects.toThrow('Unknown concept')
    const mine = await e.addQuestion('How do knobs pair?')
    expect(mine.parent_concept_id).toBeNull()
    await expect(e.setQuestionConcept(mine.id, 'c_99')).rejects.toThrow('Unknown concept')
    expect((await e.setQuestionConcept(mine.id, 'c_02')).parent_concept_id).toBe('c_02')
    target = mine.id
    const view = await e.startFromQuestion(mine.id)
    expect((await e.setQuestionConcept(mine.id, null)).parent_concept_id).toBeNull()
    expect((await e.open(view.id)).conceptId).toBeNull()
    await e.setQuestionConcept(mine.id, 'c_02')
    expect((await e.open(view.id)).conceptId).toBe('c_02')
    await e.send(view.id, 'Explain')
    await e.settle()
    await e.confirm(mine.id)
    e.compileNow()
    await e.settle()
    expect((await readConceptFiles(dir)).concepts[0]!.status).toBe('mastered')
    expect(calls.some((c) => c.taskType === 'wiki_compiler')).toBe(true)
    await expect(e.setQuestionConcept(mine.id, null)).rejects.toThrow('resolved')
  })

  it('[R-DESK-15] a session can be renamed, and deleting it removes the transcript and context and frees the card that pointed at it', async () => {
    const { e } = await engine()
    const mine = await e.addQuestion('How do knobs pair?')
    const view = await e.startFromQuestion(mine.id)
    await e.send(view.id, 'Explain')
    await e.settle()
    await e.renameSession(view.id, '  Knobs and holes  ')
    expect((await e.open(view.id)).title).toBe('Knobs and holes')
    await expect(e.renameSession(view.id, '   ')).rejects.toThrow('empty')
    expect(e.queue.get(mine.id)!.session_id).toBe(view.id)
    await e.deleteSession(view.id)
    await expect(e.open(view.id)).rejects.toThrow()
    await expect(readFile(join(dir, `.workbench/session_context/${view.id}.json`))).rejects.toThrow()
    expect(e.queue.get(mine.id)!.session_id).toBeNull()
    expect((await e.startFromQuestion(mine.id)).id).not.toBe(view.id)
    await expect(e.deleteSession('sess_missing')).rejects.toThrow()
  })

  it('[R-PROV-25] chat_primary carries two cache layers whose text equals the system prompt; Layer 1 survives an excerpt change; routing calls set stableContext as a prefix', async () => {
    const { e, calls } = await engine()
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    await e.send(view.id, 'Why?')
    const chat = calls.filter((c) => c.taskType === 'chat_primary').at(-1)!
    expect(chat.systemBlocks).toHaveLength(2)
    expect(chat.systemBlocks!.map((b) => b.text).join('')).toBe(chat.systemPrompt)
    const layer1 = chat.systemBlocks![0]!.text
    await e.setSessionSources(view.id, [{ source: 'raw/b.pdf', chunkId: 's1' }])
    await e.send(view.id, 'Again?')
    const next = calls.filter((c) => c.taskType === 'chat_primary').at(-1)!
    expect(next.systemBlocks![0]!.text).toBe(layer1)
    expect(next.systemPrompt).toContain('BBBBB')
    const routing = calls.find((c) => c.taskType === 'raw_router')!
    expect(routing.stableContext).toBeTruthy()
    expect(String(routing.messages[0]!.content).startsWith(routing.stableContext!)).toBe(true)
  })

  it('[R-CTX-11] passages can be attached to a running session and detached again; only the excerpts part of the stored context changes', async () => {
    const { e, calls } = await engine()
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    expect(view.context.routed.map((r) => r.source)).toEqual(['raw/a.pdf'])
    const before = JSON.parse(await readFile(join(dir, `.workbench/session_context/${view.id}.json`), 'utf-8')) as { system: string }
    const attached = await e.setSessionSources(view.id, [{ source: 'raw/b.pdf', chunkId: 's1' }])
    expect(attached.context.routed.map((r) => [r.source, r.manual ?? false])).toEqual([['raw/a.pdf', false], ['raw/b.pdf', true]])
    const after = JSON.parse(await readFile(join(dir, `.workbench/session_context/${view.id}.json`), 'utf-8')) as { system: string }
    expect(after.system).toContain('BBBBB')
    expect(after.system).toContain('[^raw/b.pdf#s1]')
    expect(after.system.startsWith(before.system.slice(0, before.system.indexOf('# Source excerpts')))).toBe(true)
    // The same passage twice counts once; a passage that is not in any ingested source, or a sixth one, is refused.
    expect((await e.setSessionSources(view.id, [{ source: 'raw/b.pdf', chunkId: 's1' }, { source: 'raw/b.pdf', chunkId: 's1' }])).context.routed).toHaveLength(2)
    await expect(e.setSessionSources(view.id, [{ source: 'raw/b.pdf', chunkId: 'nope' }])).rejects.toThrow('not in the ingested')
    const many = Array.from({ length: 6 }, (_, i) => ({ source: 'raw/b.pdf', chunkId: `s${i}` }))
    await expect(e.setSessionSources(view.id, many)).rejects.toThrow('At most 5')
    const detached = await e.setSessionSources(view.id, [])
    expect(detached.context.routed.map((r) => r.source)).toEqual(['raw/a.pdf'])
    expect(JSON.parse(await readFile(join(dir, `.workbench/session_context/${view.id}.json`), 'utf-8')).system).not.toContain('BBBBB')
    // Routing again keeps what was attached by hand.
    await e.setSessionSources(view.id, [{ source: 'raw/b.pdf', chunkId: 's1' }])
    const routedAgain = calls.filter((c) => c.taskType === 'raw_router').length
    const again = await e.setSessionSources(view.id, [{ source: 'raw/b.pdf', chunkId: 's1' }], true)
    expect(calls.filter((c) => c.taskType === 'raw_router').length).toBeGreaterThan(routedAgain)
    expect(again.context.routed.some((r) => r.manual && r.source === 'raw/b.pdf')).toBe(true)
  })

  it('[R-SNAP-07] after a rollback removed a concept, its questions stay but belong to no concept', async () => {
    const { e } = await engine()
    const kept = (await e.queue.add({ question: 'Stays?', source: 'kickoff', parent_concept_id: 'c_02' })).item
    const orphan = (await e.queue.add({ question: 'Orphan?', source: 'kickoff', parent_concept_id: 'c_gone' })).item
    expect(await e.reconcileAfterRollback()).toBe(1)
    expect(e.queue.get(orphan.id)).toMatchObject({ parent_concept_id: null, question: 'Orphan?' })
    expect(e.queue.get(kept.id)!.parent_concept_id).toBe('c_02')
    expect(await e.reconcileAfterRollback()).toBe(0)
  })

  it('[R-CTX-12] edits to one session file made at the same time all land, and a changed concept is published at once', async () => {
    const { e } = await engine()
    const mine = await e.addQuestion('How do knobs pair?')
    await e.setQuestionConcept(mine.id, 'c_02')
    const view = await e.startFromQuestion(mine.id)
    const edit = (e as unknown as { updateSession(id: string, change: (f: { messages: { id: string; role: string; text: string; at: string }[] }) => void): Promise<unknown> }).updateSession.bind(e)
    await Promise.all(Array.from({ length: 12 }, (_, i) => edit(view.id, (f) => void f.messages.push({ id: `m_${i}`, role: 'user', text: `n${i}`, at: 't' }))))
    expect((await e.open(view.id)).messages.map((m) => m.text)).toEqual(Array.from({ length: 12 }, (_, i) => `n${i}`))
    sessions.length = 0
    await e.setQuestionConcept(mine.id, null)
    expect(sessions.at(-1)).toMatchObject({ id: view.id, conceptId: null })
  })

  it('[R-CTX-11] an automatic passage whose source disappeared does not stop other passages being attached or detached', async () => {
    const { e } = await engine()
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    expect(view.context.routed.map((r) => r.source)).toEqual(['raw/a.pdf'])
    await rm(join(dir, '.workbench/raw_cache/a'), { recursive: true })
    const after = await e.setSessionSources(view.id, [{ source: 'raw/b.pdf', chunkId: 's1' }])
    expect(after.context.routed.map((r) => [r.source, r.manual ?? false])).toEqual([['raw/b.pdf', true]])
    expect((await e.setSessionSources(view.id, [])).context.routed).toEqual([])
  })

  it('[R-Q-01] /q queues without calling the model; bubbles and selections are queued with session context', async () => {
    const { e, calls } = await engine()
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    const before = calls.length
    const { queued } = await e.send(view.id, '/q Where is the T366W mutation?')
    expect(calls.length).toBe(before)
    expect(queued).toMatchObject({ question: 'Where is the T366W mutation?', source: 'slash', parent_session_id: view.id, parent_concept_id: 'c_02' })
    expect(await e.send(view.id, '/q   ')).toEqual({})

    await e.send(view.id, 'Explain')
    const reply = sessions.at(-1)!.messages.at(-1)!
    const bubble = await e.queueBubble(view.id, reply.id, 1)
    expect(bubble).toMatchObject({ question: 'Why T366W?', source: 'bubble' })
    expect(sessions.at(-1)!.messages.at(-1)!.queued).toEqual([1])
    const sel = await e.queueSelection(view.id, '  heavy chains  ')
    expect(sel).toMatchObject({
      question: 'heavy chains',
      source: 'selection',
      source_ref: { type: 'session', id_or_url: view.id, excerpt: 'heavy chains' }
    })
  })

  it('[R-Q-05] marks answered, non-archived questions above the threshold as suspected', async () => {
    let ids: string[] = []
    const { e, calls } = await engine({
      queue_resolver: () =>
        JSON.stringify({
          results: [
            { id: ids[0], confidence: 0.9, draft_answer: 'Because CH3.' },
            { id: ids[1], confidence: 0.5, draft_answer: 'meh' },
            { id: ids[2], confidence: 0.99, draft_answer: 'x' }
          ]
        })
    })
    const q1 = (await e.queue.add({ question: 'Q1', source: 'kickoff', parent_concept_id: 'c_02' })).item
    const q2 = (await e.queue.add({ question: 'Q2', source: 'kickoff', parent_concept_id: 'c_02' })).item
    const q3 = (await e.queue.add({ question: 'Q3', source: 'kickoff', parent_concept_id: 'c_02' })).item
    await e.setFlags(q3.id, { archived: true })
    ids = [q1.id, q2.id, q3.id]
    const view = await e.startFromQuestion(q1.id)
    await e.send(view.id, 'Explain')
    await e.settle()
    const prompt = String(calls.find((c) => c.taskType === 'queue_resolver')!.messages[0]!.content)
    expect(prompt).not.toContain('Q3')
    // The open-question list is the stable part and comes first; this turn's exchange comes last.
    expect(prompt.indexOf('Open questions:')).toBeLessThan(prompt.indexOf('Latest exchange'))
    expect(e.queue.get(q1.id)).toMatchObject({
      status: 'suspected_resolved',
      suspected_evidence: { session_id: view.id, draft_answer: 'Because CH3.', confidence: 0.9 }
    })
    expect(e.queue.get(q2.id)!.status).toBe('open')
    expect(e.queue.get(q3.id)!.status).toBe('open')
  })

  it('[R-Q-07] confirming the last open question of an exploring concept masters it and compiles the conclusion', async () => {
    let target = ''
    const { e, calls } = await engine({
      queue_resolver: () => JSON.stringify({ results: [{ id: target, confidence: 0.95, draft_answer: 'Conclusion.' }] })
    })
    const q1 = (await e.queue.add({ question: 'Q1', source: 'kickoff', parent_concept_id: 'c_02' })).item
    const archived = (await e.queue.add({ question: 'Later', source: 'kickoff', parent_concept_id: 'c_02' })).item
    await e.setFlags(archived.id, { archived: true })
    target = q1.id
    const view = await e.startFromQuestion(q1.id)
    await e.send(view.id, 'Explain')
    await e.settle()
    await e.confirm(q1.id)
    e.compileNow()
    await e.settle()
    const concept = (await readConceptFiles(dir)).concepts[0]!
    expect(concept.status).toBe('mastered')
    const compile = calls
      .filter((c) => c.taskType === 'wiki_compiler')
      .map((c) => String(c.messages[0]!.content))
      .join('\n')
    expect(compile).toContain('Resolved — Q: Q1\nA: Conclusion.')
  })

  it('[R-CTX-04] a child of an unfinished session gets a temporary parent summary', async () => {
    const { e, calls } = await engine()
    const root = (await e.queue.add({ question: 'Root', source: 'kickoff', parent_concept_id: 'c_02' })).item
    const parent = await e.startFromQuestion(root.id)
    await e.send(parent.id, 'Explain')
    const { queued } = await e.send(parent.id, '/q Child question')
    const child = await e.startFromQuestion(queued!.id)
    expect(child.context).toMatchObject({ parentSummary: 'temp', parentPreview: 'Parent summary text.' })
    expect(e.queue.get(queued!.id)).toMatchObject({ parent_summary: 'Parent summary text.', parent_summary_finalized: false })
    expect(calls.filter((c) => c.taskType === 'session_summarizer')).toHaveLength(1)
    const system = JSON.parse(await readFile(join(dir, SESSION_CONTEXT_DIR, `${child.id}.json`), 'utf-8')).system as string
    expect(system).toContain('# Parent session summary\n\nParent summary text.')
  })

  it('[R-DESK-02] waits for a background reply before summarizing it once', async () => {
    let release!: (text: string) => void
    let start!: () => void
    const started = new Promise<void>((resolve) => {
      start = resolve
    })
    const { e, calls } = await engine({
      chat_primary: async () => {
        start()
        return new Promise<string>((r) => {
          release = r
        })
      }
    })
    const q = await e.queue.add({ question: 'Background', source: 'slash' })
    const s = await e.startFromQuestion(q.item.id)
    const pending = e.send(s.id, 'First')
    await started
    e.focus(null)
    release('Last answer')
    await pending
    await e.settle()
    expect(calls.filter((c) => c.taskType === 'session_summarizer')).toHaveLength(1)
    expect((await e.view(s.id)).summaryFinal).toBe(true)
  })

  it('[R-BRW-03] links a webpage to only one turn', async () => {
    const { e, calls } = await engine()
    const q = await e.queue.add({
      question: 'Article',
      source: 'selection',
      source_ref: { type: 'browser', excerpt: 'Original selection', id_or_url: 'https://example.org' }
    })
    const s = await e.startFromQuestion(q.item.id)
    await e.send(s.id, 'First', 'Once only')
    await e.send(s.id, 'Second')
    const chat = calls.filter((c) => c.taskType === 'chat_primary')
    expect(chat[0]?.systemPrompt).toContain('Original selection')
    expect(chat[0]?.systemPrompt).toBe(chat[1]?.systemPrompt)
    expect(JSON.stringify(chat[0]?.messages)).toContain('Once only')
    expect(JSON.stringify(chat[1]?.messages)).not.toContain('Once only')
  })

  it('[R-CTX-05] switching away finalizes the summary and back-fills open children only', async () => {
    let n = 0
    const { e } = await engine({ session_summarizer: () => JSON.stringify({ summary: `Final ${++n}` }) })
    const root = (await e.queue.add({ question: 'Root', source: 'kickoff', parent_concept_id: 'c_02' })).item
    const other = (await e.queue.add({ question: 'Other', source: 'kickoff', parent_concept_id: 'c_02' })).item
    const parent = await e.startFromQuestion(root.id)
    await e.send(parent.id, 'Explain')
    const open = (await e.send(parent.id, '/q Open child')).queued!
    await e.startFromQuestion(other.id)
    await e.settle()
    const file = parseSession(await readFile(join(dir, 'sessions', `${parent.id}.md`), 'utf-8'))
    expect(file.meta).toMatchObject({ summary: 'Final 1', summary_final: true })
    expect(e.queue.get(open.id)).toMatchObject({ parent_summary: 'Final 1', parent_summary_finalized: true })

    await e.open(parent.id)
    await e.open((await e.startFromQuestion(other.id)).id)
    await e.settle()
    expect(n).toBe(1)
  })

  it('a failed reply keeps the partial text with a structured error; retry regenerates it', async () => {
    let fail = true
    const { e } = await engine({
      chat_primary: () => {
        if (fail) throw new Error('boom')
        return 'Recovered.'
      }
    })
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    await e.send(view.id, 'Explain')
    expect(sessions.at(-1)!.messages.at(-1)).toMatchObject({ role: 'assistant', text: '', error: { kind: 'unreadable', message: 'boom' } })
    fail = false
    await e.retry(view.id)
    const msgs = sessions.at(-1)!.messages
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(msgs[1]).toMatchObject({ text: 'Recovered.' })
    expect(msgs[1]!.error).toBeUndefined()
  })

  it('[R-CTX-13] rewind writes the last reply afresh, or re-sends an edited question and drops what followed; only the last reply may be rewritten', async () => {
    let n = 0
    const { e } = await engine({ chat_primary: () => `Answer ${++n}` })
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    await e.send(view.id, 'First')
    await e.send(view.id, 'Second')
    let msgs = sessions.at(-1)!.messages
    expect(msgs.map((m) => m.text)).toEqual(['First', 'Answer 1', 'Second', 'Answer 2'])
    // The last reply is written again.
    await e.rewind(view.id, msgs[3]!.id)
    msgs = sessions.at(-1)!.messages
    expect(msgs.map((m) => m.text)).toEqual(['First', 'Answer 1', 'Second', 'Answer 3'])
    // An earlier reply cannot be rewritten.
    await expect(e.rewind(view.id, msgs[1]!.id)).rejects.toThrow('Only the last reply')
    // An edited question drops everything after it.
    await e.rewind(view.id, msgs[0]!.id, '  First, reworded ')
    msgs = sessions.at(-1)!.messages
    expect(msgs.map((m) => m.text)).toEqual(['First, reworded', 'Answer 4'])
    await expect(e.rewind(view.id, msgs[0]!.id, '   ')).rejects.toThrow('empty')
    await expect(e.rewind(view.id, 'm_00000000000000000000000000')).rejects.toThrow('gone')
  })

  it('[R-CTX-13] two rewinds at once start one reply: the session is taken in the step it is checked, and free again afterwards', async () => {
    let n = 0
    const { e } = await engine({ chat_primary: () => `Answer ${++n}` })
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    await e.send(view.id, 'First')
    const last = sessions.at(-1)!.messages.at(-1)!
    const results = await Promise.allSettled([e.rewind(view.id, last.id), e.rewind(view.id, last.id)])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(sessions.at(-1)!.messages.map((m) => m.text)).toEqual(['First', 'Answer 2'])
    await e.send(view.id, 'Again')
    expect(sessions.at(-1)!.messages.map((m) => m.text)).toEqual(['First', 'Answer 2', 'Again', 'Answer 3'])
  })

  it('[R-CTX-13] a summary that stood on a reply which rewinding removed is not carried into the new branch', async () => {
    const { e } = await engine({ chat_primary: () => 'Answer' })
    const { item } = await e.queue.add({ question: 'Q', source: 'kickoff', parent_concept_id: 'c_02' })
    const view = await e.startFromQuestion(item.id)
    await e.send(view.id, 'First')
    await e.send(view.id, 'Second')
    await e.settle()
    const path = join(dir, 'sessions', `${view.id}.md`)
    const file = parseSession(await readFile(path, 'utf-8'))
    file.meta = { ...file.meta, summary: 'Old', summary_final: true, summary_upto: file.messages.at(-1)!.id }
    await writeFiles(dir, { [`sessions/${view.id}.md`]: serializeSession(file) })
    await e.rewind(view.id, file.messages.at(-1)!.id)
    await e.settle()
    const after = parseSession(await readFile(path, 'utf-8'))
    expect(after.meta).toMatchObject({ summary: '', summary_final: false, summary_upto: null })
  })

  it('[R-ING-10] external changes queue only existing files under raw/', async () => {
    const { e } = await engine()
    await writeFiles(dir, { 'raw/new.md': '# New\nbody' })
    const seen: string[] = []
    const original = e.pipeline.enqueue.bind(e.pipeline)
    e.pipeline.enqueue = (f: string) => {
      seen.push(f)
      original(f)
    }
    await e.onExternalChange(['raw/new.md', 'raw/deleted.md', 'concepts/kih.md'])
    expect(seen).toEqual(['raw/new.md'])
    await e.settle()
    expect(notices.some((n) => n.kind === 'kickoff_done' || n.kind === 'ingest_failed')).toBe(true)
  })
})
