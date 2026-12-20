// @vitest-environment node
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SearchDegraded } from '../../../src/main/browser/search'
import { readConceptFiles, type Concept } from '../../../src/main/fs/concepts'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer, type FileChange } from '../../../src/main/fs/writer'
import { listTimeline } from '../../../src/main/history/snapshots'
import { change, readNote } from '../../../src/main/learning/graph'
import { describeFramework, pickEntries, planFramework, runFramework, searchQueries, webNotes, type FrameworkOutput } from '../../../src/main/learning/framework'
import { QueueStore } from '../../../src/main/learning/queue-store'
import { ConceptFrontmatterSchema, ConfigSchema } from '../../../src/shared/schema'
import type { RawCacheMeta } from '../../../src/shared/schema'
import { conceptText, fakeRouter, tempDir, writeFiles } from '../helpers'

const NOW = new Date('2026-12-12T08:00:00Z')
const concept = (over: Partial<Concept>): Concept => ({
  id: 'c_01', title: 'Core', parent_id: 'root', status: 'exploring', related_raw: [], updated_at: '', slug: 'core', file: 'concepts/core.md', body: '', ...over
})
const node = (title: string, over: Partial<FrameworkOutput['concepts'][number]> = {}): FrameworkOutput['concepts'][number] => ({ title, parent: null, summary: `About ${title}.`, ...over })
const fm = (c: FileChange) => String(c.content)

const meta: RawCacheMeta = {
  id: 'abc', source: 'raw/paper.pdf', aliases: [], sha256: 'x', kind: 'pdf', mode: 'text', title: 'Engineering BsAbs', vision_pages: [],
  page_routes: [], chunks: [], parser_version: 1, sections: [{ id: 's1', title: 'Intro', start: 0, end: 10, summary: 'Why.' }], kickoff_done: false, created_at: ''
}

describe('framework fields', () => {
  it('[R-FW-01] role, prerequisites, coverage and lock are optional, so an older concept file is still valid', () => {
    const old = { id: 'c_01', title: 'A', parent_id: 'root', status: 'blind_spot', updated_at: 'x' }
    expect(ConceptFrontmatterSchema.safeParse(old).success).toBe(true)
    expect(ConceptFrontmatterSchema.parse({ ...old, role: 'pillar', prereqs: ['c_02'], coverage: 'partial', locked: true })).toMatchObject({ role: 'pillar', prereqs: ['c_02'], coverage: 'partial', locked: true })
    expect(ConceptFrontmatterSchema.safeParse({ ...old, role: 'chapter' }).success).toBe(false)
    expect(ConfigSchema.parse({ version: 1 }).learning.framework_web_search).toBe(true)
  })
})

describe('framework planning', () => {
  it('[R-FW-02] a gap is a node without a source behind it, a covered node gains this document, and the model sees the locked ones', () => {
    const plan = planFramework(
      { concepts: [node('Developability', { role: 'pillar', coverage: 'uncovered' }), node('CrossMab', { parent: 'Developability', coverage: 'covered', role: 'concept' })] },
      [], 'raw/paper.pdf', NOW
    )
    const [gap, covered] = plan.creates
    expect(fm(gap!)).toContain('related_raw: []\n')
    expect(fm(gap!)).toContain('coverage: uncovered\n')
    expect(fm(gap!)).not.toContain('## Sources')
    expect(fm(covered!)).toContain('related_raw:\n  - raw/paper.pdf\n')
    expect(fm(covered!)).toContain('parent_id: c_01\n')
    const text = describeFramework([concept({ locked: true, role: 'topic', prereqs: ['c_02'] }), concept({ id: 'c_02', title: 'Base', slug: 'base', file: 'concepts/base.md', parent_id: 'c_01' })])
    expect(text).toContain('- Core [topic, uncovered, exploring, locked] prereqs=["Base"]')
    expect(text).toContain('- Base [concept, uncovered, exploring] parent="Core"')
  })

  it('[R-FW-02] an existing node that is not locked can be moved, retyped and given prerequisites; a gap never takes back an earlier source', () => {
    const existing = [concept({}), concept({ id: 'c_02', title: 'Pairing', slug: 'pairing', file: 'concepts/pairing.md', related_raw: ['raw/old.pdf'] })]
    const plan = planFramework({ concepts: [node('Pairing', { parent: 'Core', role: 'topic', coverage: 'uncovered', prereqs: ['Core'] })] }, existing, 'raw/paper.pdf', NOW)
    expect(plan.updates).toEqual([{ file: 'concepts/pairing.md', patch: { parent_id: 'c_01', role: 'topic', prereqs: ['c_01'] }, addSource: false }])
  })

  it('[R-FW-07] a new note takes the next free name when an unreadable file already holds its name', () => {
    const plan = planFramework({ concepts: [node('Antibody')] }, [], 'raw/p.pdf', NOW, new Set(['antibody', 'antibody-2']))
    expect(plan.creates.map((c) => c.path)).toEqual(['concepts/antibody-3.md'])
  })

  it('[R-FW-04] prerequisites drop self, unknown, repeated and loop-closing entries; parents that would loop go to the top', () => {
    const plan = planFramework(
      {
        concepts: [
          node('A', { prereqs: ['A', 'Nowhere', 'B', 'B'] }),
          node('B', { prereqs: ['A', 'C'] }),
          node('C', { prereqs: ['A'] })
        ]
      },
      [], 'raw/p.pdf', NOW
    )
    const pre = Object.fromEntries(plan.creates.map((c) => [c.path, /prereqs:\n((?: {2}- .*\n)+)/.exec(fm(c))?.[1]?.replace(/\s+/g, ' ').trim() ?? '']))
    // A needs B, B needs C; B→A would close a loop and C→A would close a longer one, so both are dropped.
    expect(pre['concepts/a.md']).toBe('- c_02')
    expect(pre['concepts/b.md']).toBe('- c_03')
    expect(pre['concepts/c.md']).toBe('')
  })

  it('[R-FW-05] a locked node keeps its parent, role and prerequisites; its coverage and sources still follow the documents', () => {
    const locked = concept({ locked: true, role: 'topic', parent_id: 'c_09' })
    const plan = planFramework({ concepts: [node('Core', { parent: null, role: 'pillar', prereqs: ['Other'], coverage: 'covered' }), node('Other')] }, [locked, concept({ id: 'c_09', title: 'Home', slug: 'home', file: 'concepts/home.md' })], 'raw/p.pdf', NOW)
    expect(plan.updates).toEqual([{ file: 'concepts/core.md', patch: { coverage: 'covered' }, addSource: true }])
  })
})

describe('entry questions', () => {
  it('[R-FW-06] only unmastered nodes whose prerequisites are mastered qualify; pieces come before areas, covered before gaps, at most two', () => {
    const list = [
      concept({ id: 'c_01', role: 'pillar', status: 'blind_spot', related_raw: ['x'] }),
      concept({ id: 'c_02', status: 'mastered', related_raw: ['x'] }),
      concept({ id: 'c_03', status: 'blind_spot', prereqs: ['c_02'], related_raw: ['x'] }),
      concept({ id: 'c_04', status: 'blind_spot', prereqs: ['c_03'], related_raw: ['x'] }),
      concept({ id: 'c_05', status: 'blind_spot', coverage: 'uncovered' }),
      concept({ id: 'c_06', status: 'blind_spot', related_raw: ['x'] })
    ]
    const q = new Map(list.map((c) => [c.id, `Q ${c.id}`]))
    expect(pickEntries(list, q).map((e) => e.id)).toEqual(['c_03', 'c_06'])
    expect(pickEntries(list, new Map([['c_04', 'Q'], ['c_02', 'Q']]))).toEqual([])
  })
})

describe('runFramework', () => {
  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => ({ dir, cleanup } = await tempDir()))
  afterEach(() => cleanup())
  const logs: { event: string; payload?: Record<string, unknown> }[] = []
  const logger = { log: (event: string, payload?: Record<string, unknown>) => void logs.push({ event, payload }) } as never
  beforeEach(() => void (logs.length = 0))

  const setup = async () => {
    const writer = new Writer(dir, new InternalWrites())
    const queue = new QueueStore(dir, writer)
    await queue.load()
    return { writer, queue }
  }

  it('[R-FW-03] web notes go into the prompt; queries are the document and its top-level areas; the switch turns the search off', async () => {
    expect(searchQueries(meta, [concept({}), concept({ id: 'c_02', title: 'Sub', parent_id: 'c_01' })])).toEqual(['Engineering BsAbs', 'Core'])
    const searched: string[][] = []
    const search = async (q: string[]) => (searched.push(q), [{ title: 'Overview', url: 'https://example.org/a', snippet: 'Bispecific formats.' }])
    const { writer, queue } = await setup()
    const { router, calls } = fakeRouter({ wiki_compiler: () => JSON.stringify({ concepts: [] }) })
    await runFramework({ root: dir, writer, router, queue, search, webSearch: true }, meta, 'text')
    expect(String(calls[0]!.messages[0]!.content)).toContain('Web notes:\n- Overview (https://example.org/a): Bispecific formats.')
    await runFramework({ root: dir, writer, router, queue, search, webSearch: false }, meta, 'text')
    expect(searched).toHaveLength(1)
    expect(String(calls[1]!.messages[0]!.content)).not.toContain('Web notes')
  })

  it('[R-FW-03] when the search cannot go on, the update goes on with the sources and prior knowledge, and the degrade is logged', async () => {
    const search = async () => Promise.reject(new SearchDegraded('captcha'))
    expect(await webNotes({ search, logger }, meta, [])).toBe('')
    expect(logs).toEqual([{ event: 'ingest.degraded', payload: { where: 'framework.web_search', source: 'raw/paper.pdf', reason: 'captcha' } }])
    const { writer, queue } = await setup()
    const { router } = fakeRouter({ wiki_compiler: () => JSON.stringify({ concepts: [node('Alpha', { question: 'Why alpha?' })] }) })
    await runFramework({ root: dir, writer, router, queue, search, logger, now: () => NOW }, meta, 'text')
    expect((await readConceptFiles(dir)).concepts.map((c) => c.slug)).toEqual(['alpha'])
    const aborted = new AbortController()
    aborted.abort()
    await expect(webNotes({ search: async () => Promise.reject(new Error('stop')), signal: aborted.signal }, meta, [])).rejects.toThrow('stop')
  })

  it('[R-FW-07] one update is one snapshot, and a note edited while it ran is read again and keeps the person’s change', async () => {
    await writeFiles(dir, { 'concepts/core.md': conceptText({ id: 'c_01', title: 'Core' }, 'notes\n') })
    const { writer, queue } = await setup()
    const real = writer.commit.bind(writer)
    let first = true
    writer.commit = async (changes, meta2) => {
      if (first) {
        first = false
        await writeFile(join(dir, 'concepts/core.md'), conceptText({ id: 'c_01', title: 'Core', extra: 'tags: [mine]\n' }, 'notes edited\n'))
      }
      return real(changes, meta2)
    }
    const { router } = fakeRouter({ wiki_compiler: () => JSON.stringify({ concepts: [node('Core', { coverage: 'covered', role: 'pillar' }), node('New piece', { parent: 'Core' })] }) })
    await runFramework({ root: dir, writer, router, queue, now: () => NOW }, meta, 'text')
    const core = await readFile(join(dir, 'concepts/core.md'), 'utf-8')
    expect(core).toContain('tags: [mine]')
    expect(core).toContain('role: pillar')
    expect(core).toContain('  - raw/paper.pdf')
    expect(core.endsWith('notes edited\n')).toBe(true)
    expect((await listTimeline(dir)).filter((t) => t.reason === 'framework raw/paper.pdf')).toHaveLength(1)
  })

  it('[R-FW-07] a note of the same name that appears while the update runs is never overwritten: the update is planned again and adds its source to it', async () => {
    const { writer, queue } = await setup()
    const real = writer.commit.bind(writer)
    let first = true
    writer.commit = async (changes, meta2) => {
      if (first) {
        first = false
        await mkdir(join(dir, 'concepts'), { recursive: true })
        await writeFile(join(dir, 'concepts/newcomer.md'), conceptText({ id: 'c_09', title: 'Newcomer' }, 'Written by hand.\n'))
      }
      return real(changes, meta2)
    }
    const { router } = fakeRouter({ wiki_compiler: () => JSON.stringify({ concepts: [node('Newcomer', { coverage: 'covered' })] }) })
    await runFramework({ root: dir, writer, router, queue, now: () => NOW }, meta, 'text')
    const text = await readFile(join(dir, 'concepts/newcomer.md'), 'utf-8')
    expect(text).toContain('id: c_09')
    expect(text).toContain('Written by hand.')
    expect(text).toContain('  - raw/paper.pdf')
    expect((await readConceptFiles(dir)).concepts).toHaveLength(1)
  })

  it('[R-FW-04] after a conflict the prerequisites are checked again against what is on disk: a loop made meanwhile is not closed', async () => {
    await writeFiles(dir, { 'concepts/a.md': conceptText({ id: 'c_01', title: 'A' }), 'concepts/b.md': conceptText({ id: 'c_02', title: 'B' }) })
    const { writer, queue } = await setup()
    const real = writer.commit.bind(writer)
    let first = true
    writer.commit = async (changes, meta2) => {
      if (first) {
        first = false
        // The person makes A depend on B while the update is about to make B depend on A.
        await writeFile(join(dir, 'concepts/a.md'), conceptText({ id: 'c_01', title: 'A', extra: 'prereqs: [c_02]\n' }))
      }
      return real(changes, meta2)
    }
    const { router } = fakeRouter({ wiki_compiler: () => JSON.stringify({ concepts: [node('A', { coverage: 'covered' }), node('B', { prereqs: ['A'] })] }) })
    await runFramework({ root: dir, writer, router, queue, now: () => NOW }, meta, 'text')
    const byId = new Map((await readConceptFiles(dir)).concepts.map((c) => [c.id, c]))
    expect(byId.get('c_01')!.prereqs).toEqual(['c_02'])
    expect(byId.get('c_02')!.prereqs ?? []).toEqual([])
  })

  it('[R-FW-07] a note deleted while the update ran is skipped, not a crash', async () => {
    await writeFiles(dir, { 'concepts/core.md': conceptText({ id: 'c_01', title: 'Core' }), 'concepts/other.md': conceptText({ id: 'c_02', title: 'Other' }) })
    const { writer, queue } = await setup()
    const real = writer.commit.bind(writer)
    let first = true
    writer.commit = async (changes, meta2) => {
      if (first) {
        first = false
        await rm(join(dir, 'concepts/core.md'))
        await writeFile(join(dir, 'concepts/other.md'), conceptText({ id: 'c_02', title: 'Other', extra: 'tags: [x]\n' }))
      }
      return real(changes, meta2)
    }
    const { router } = fakeRouter({ wiki_compiler: () => JSON.stringify({ concepts: [node('Core', { coverage: 'covered' }), node('Other', { coverage: 'covered' })] }) })
    await expect(runFramework({ root: dir, writer, router, queue, now: () => NOW }, meta, 'text')).resolves.toBeDefined()
    expect((await readConceptFiles(dir)).concepts.find((c) => c.id === 'c_02')!.related_raw).toEqual(['raw/paper.pdf'])
  })

  it('[R-FW-06] an update does not ask a second entry question about a concept that still has one waiting', async () => {
    const { writer, queue } = await setup()
    const { router } = fakeRouter({ wiki_compiler: () => JSON.stringify({ concepts: [node('Alpha', { question: 'Why alpha?' })] }) })
    await runFramework({ root: dir, writer, router, queue, now: () => NOW }, meta, 'text')
    expect(queue.all().map((q) => q.question)).toEqual(['Why alpha?'])
    await runFramework({ root: dir, writer, router, queue, now: () => NOW }, meta, 'text')
    expect(queue.all().map((q) => q.question)).toEqual(['Why alpha?'])
  })

  it('[R-FW-05] a node locked while the update ran keeps its structure', async () => {
    await writeFiles(dir, { 'concepts/core.md': conceptText({ id: 'c_01', title: 'Core' }), 'concepts/home.md': conceptText({ id: 'c_02', title: 'Home' }) })
    const { writer, queue } = await setup()
    const real = writer.commit.bind(writer)
    let first = true
    writer.commit = async (changes, meta2) => {
      if (first) {
        first = false
        await writeFile(join(dir, 'concepts/core.md'), conceptText({ id: 'c_01', title: 'Core', extra: 'locked: true\n' }))
      }
      return real(changes, meta2)
    }
    const { router } = fakeRouter({ wiki_compiler: () => JSON.stringify({ concepts: [node('Core', { parent: 'Home', role: 'topic' }), node('Home')] }) })
    await runFramework({ root: dir, writer, router, queue, now: () => NOW }, meta, 'text')
    const core = (await readConceptFiles(dir)).concepts.find((c) => c.slug === 'core')!
    expect(core).toMatchObject({ parent_id: 'root', locked: true })
    expect(core.role).toBeUndefined()
    expect(core.related_raw).toEqual(['raw/paper.pdf'])
  })
})

describe('locking by hand', () => {
  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => ({ dir, cleanup } = await tempDir()))
  afterEach(() => cleanup())

  it('[R-FW-05] changing a node’s title, parent or prerequisites by hand locks it; other edits, and an unlock on its own, do not', async () => {
    await writeFiles(dir, { 'concepts/a.md': conceptText({ id: 'a', title: 'A' }, 'body'), 'concepts/b.md': conceptText({ id: 'b', title: 'B' }) })
    const writer = new Writer(dir, new InternalWrites())
    const edit = async (over: Record<string, unknown>) => {
      const note = await readNote(dir, 'a')
      expect(await change(dir, writer, { kind: 'edit', note: { ...note, ...over } }, [])).toBe('ok')
      return readNote(dir, 'a')
    }
    expect((await edit({ body: 'new text', status: 'mastered' })).locked).toBeUndefined()
    expect((await edit({ parent_id: 'b' })).locked).toBe(true)
    expect((await edit({ locked: false })).locked).toBe(false)
    expect((await edit({ prereqs: ['b'] }))).toMatchObject({ locked: true, prereqs: ['b'] })
    expect((await edit({ title: 'A renamed', locked: false })).locked).toBe(true)
  })
})

describe('removing a concept', () => {
  it('[R-FW-04] a note the tree left out (its parent is missing) loses the prerequisite too, and a note that vanishes meanwhile is skipped', async () => {
    await writeFiles(dir, {
      'concepts/a.md': conceptText({ id: 'a', title: 'A' }),
      'concepts/lost.md': conceptText({ id: 'lost', title: 'Lost', parent_id: 'ghost', extra: 'prereqs: [a]\n' })
    })
    const writer = new Writer(dir, new InternalWrites())
    const note = await readNote(dir, 'a')
    expect(await change(dir, writer, { kind: 'remove', id: 'a', hash: note.hash }, [])).toBe('ok')
    expect((await readConceptFiles(dir)).concepts.find((c) => c.id === 'lost')?.prereqs ?? []).toEqual([])
  })

  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => ({ dir, cleanup } = await tempDir()))
  afterEach(() => cleanup())

  it('[R-FW-04] removing a concept also takes it out of the prerequisites of the others', async () => {
    await writeFiles(dir, {
      'concepts/a.md': conceptText({ id: 'a', title: 'A' }),
      'concepts/b.md': conceptText({ id: 'b', title: 'B', extra: 'prereqs: [a]\n' }),
      'concepts/c.md': conceptText({ id: 'c', title: 'C', extra: 'prereqs: [a, b]\n' })
    })
    const writer = new Writer(dir, new InternalWrites())
    const note = await readNote(dir, 'a')
    expect(await change(dir, writer, { kind: 'remove', id: 'a', hash: note.hash }, [])).toBe('ok')
    const left = (await readConceptFiles(dir)).concepts
    expect(left.map((c) => [c.id, c.prereqs ?? []])).toEqual([['b', []], ['c', ['b']]])
  })
})
