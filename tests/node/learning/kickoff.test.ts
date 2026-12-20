// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RawCacheMeta } from '../../../src/shared/schema'
import { readConceptFiles, type Concept } from '../../../src/main/fs/concepts'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { listTimeline } from '../../../src/main/history/snapshots'
import { extractShortDoc, nextConceptId, planFramework, runFramework, type FrameworkOutput } from '../../../src/main/learning/framework'
import { QueueStore } from '../../../src/main/learning/queue-store'
import { slugify } from '../../../src/main/learning/slug'
import { conceptText, fakeRouter, tempDir, writeFiles } from '../helpers'

const NOW = new Date('2026-12-12T08:00:00Z')
const existing = (over: Partial<Concept>): Concept => ({
  id: 'c_01', title: 'Core', parent_id: 'root', status: 'exploring', related_raw: [], updated_at: '', slug: 'core', file: 'concepts/core.md', body: '', ...over
})

describe('kickoff planning', () => {
  it('[R-KICK-02] slugs keep letters and digits of any script', () => {
    expect(slugify('Knobs-into-Holes (KiH) 工程')).toBe('knobs-into-holes-kih-工程')
    expect(slugify('  ＣＨ３ domain!!  ')).toBe('ch3-domain')
    expect(slugify('***')).toBe('concept')
    expect(slugify('a'.repeat(59) + ' bcd')).toBe('a'.repeat(59))
  })

  it('[R-KICK-03] numbers new concepts after the highest c_NN', () => {
    const next = nextConceptId(['c_02', 'c_10', 'custom'])
    expect([next(), next()]).toEqual(['c_11', 'c_12'])
    expect(nextConceptId([])()).toBe('c_01')
  })

  it('[R-KICK-03] concepts that name each other as parent: the first pairing is kept and the one that would close the loop goes to the top', () => {
    const plan = planFramework({ concepts: [{ title: 'Alpha', parent: 'Beta', summary: 'a' }, { title: 'Beta', parent: 'Alpha', summary: 'b' }, { title: 'Gamma', parent: 'Alpha', summary: 'c' }] }, [], 'raw/p.pdf', NOW)
    expect(plan.creates.map((c) => /parent_id: (\S+)/.exec(String(c.content))![1])).toEqual(['c_02', 'root', 'c_01'])
  })

  it('[R-KICK-03] links existing concepts, creates new ones as blind spots and resolves parents in any order', () => {
    const output: FrameworkOutput = {
      concepts: [
        { title: 'Light chain pairing', parent: 'Core', summary: 'Mispairing of light chains.' },
        { title: 'CrossMab', parent: 'Light chain pairing', summary: 'Domain swap.' },
        { title: 'Core', parent: 'Something else', summary: 'ignored for existing' },
        { title: 'Orphan', parent: 'Unknown parent', summary: 's' }
      ]
    }
    const plan = planFramework(output, [existing({})], 'raw/paper.pdf', NOW)
    expect(plan.updates).toEqual([{ file: 'concepts/core.md', patch: {}, addSource: true }])
    expect(plan.created).toEqual(['light-chain-pairing', 'crossmab', 'orphan'])
    const files = Object.fromEntries(plan.creates.map((c) => [c.path, String(c.content)]))
    expect(files['concepts/light-chain-pairing.md']).toBe(
      '---\nid: c_02\ntitle: Light chain pairing\nparent_id: c_01\nstatus: blind_spot\nrelated_raw:\n  - raw/paper.pdf\nupdated_at: 2026-12-12T08:00:00.000Z\n---\n## Summary\n\nMispairing of light chains.\n\n## Sources\n\n- raw/paper.pdf\n'
    )
    expect(files['concepts/crossmab.md']).toContain('parent_id: c_02\n')
    expect(files['concepts/orphan.md']).toContain('parent_id: root\n')
  })

  it('[R-KICK-03] a parent that is an existing concept the output does not repeat is still resolved', () => {
    const plan = planFramework({ concepts: [{ title: 'CrossMab', parent: 'Core', summary: 'Domain swap.' }] }, [existing({})], 'raw/paper.pdf', NOW)
    expect(plan.created).toEqual(['crossmab'])
    expect(String(plan.creates[0]!.content)).toContain('parent_id: c_01\n')
  })

  it('[R-KICK-03] a concept already linked to the document is left alone', () => {
    const plan = planFramework({ concepts: [{ title: 'core', parent: null, summary: '' }] }, [existing({ related_raw: ['raw/paper.pdf'] })], 'raw/paper.pdf', NOW)
    expect(plan).toMatchObject({ creates: [], updates: [] })
  })
})

describe('runFramework', () => {
  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => ({ dir, cleanup } = await tempDir()))
  afterEach(() => cleanup())

  const meta: RawCacheMeta = {
    id: 'abc', source: 'raw/paper.pdf', aliases: [], sha256: 'x', kind: 'pdf', mode: 'text', title: 'Engineering BsAbs', vision_pages: [],
    page_routes: [], chunks: [], parser_version: 1,
    sections: [{ id: 's1', title: 'Intro', start: 0, end: 10, summary: 'Why bispecifics.' }], kickoff_done: false, created_at: ''
  }

  it('[R-KICK-01] sends title, outline, existing concepts and at most 12000 characters of text', async () => {
    await writeFiles(dir, { 'concepts/core.md': conceptText({ id: 'c_01', title: 'Core' }) })
    const writer = new Writer(dir, new InternalWrites())
    const { router, calls } = fakeRouter({ wiki_compiler: () => JSON.stringify({ concepts: [] }) })
    await runFramework({ root: dir, writer, router, queue: new QueueStore(dir, writer) }, meta, 'x'.repeat(20000))
    const prompt = String(calls[0]!.messages[0]!.content)
    expect(prompt).toContain('Document: Engineering BsAbs (raw/paper.pdf)')
    expect(prompt).toContain('Existing framework:\n- Core [')
    expect(prompt).toContain('- Intro: Why bispecifics.')
    expect(prompt.match(/x+$/)![0]).toHaveLength(12000)
    expect(calls[0]!.jsonSchema).toBeTruthy()
  })

  it('[R-KICK-04] writes all concepts in one snapshot, keeps linked files intact and queues only the entry questions', async () => {
    await writeFiles(dir, { 'concepts/core.md': conceptText({ id: 'c_01', title: 'Core', extra: 'tags: [x] # keep\n' }, 'my notes\n') })
    const writer = new Writer(dir, new InternalWrites())
    const queue = new QueueStore(dir, writer)
    await queue.load()
    const output: FrameworkOutput = {
      concepts: [
        { title: 'Core', parent: null, summary: '', question: 'What is core?', role: 'pillar' },
        { title: 'CrossMab', parent: 'Core', summary: 'Domain swap.', question: 'Question 1?', coverage: 'covered' },
        { title: 'Charge pairs', parent: 'Core', summary: 'Steering.', question: 'Question 2?', coverage: 'covered' },
        { title: 'Extra', parent: 'Core', summary: 'More.', question: 'Question 3?', coverage: 'covered' }
      ]
    }
    const { router } = fakeRouter({ wiki_compiler: () => JSON.stringify(output) })
    await runFramework({ root: dir, writer, router, queue, now: () => NOW }, meta, 'text')

    const timeline = await listTimeline(dir)
    expect(timeline).toHaveLength(1)
    expect(timeline[0]).toMatchObject({ reason: 'framework raw/paper.pdf', affected_files: ['concepts/core.md'], absent: ['concepts/charge-pairs.md', 'concepts/crossmab.md', 'concepts/extra.md'] })
    const core = await readFile(join(dir, 'concepts/core.md'), 'utf-8')
    expect(core).toContain('tags: [x] # keep\n')
    expect(core).toContain('related_raw:\n  - raw/paper.pdf\n')
    expect(core.endsWith('---\nmy notes\n')).toBe(true)
    const { concepts } = await readConceptFiles(dir)
    expect(concepts.find((c) => c.slug === 'crossmab')).toMatchObject({ id: 'c_02', parent_id: 'c_01', status: 'blind_spot' })
    // R-FW-06: concepts come before the area that holds them, so the two new pieces are the entries.
    expect(queue.all().map((q) => [q.question, q.source, q.parent_concept_id])).toEqual([
      ['Question 1?', 'kickoff', 'c_02'],
      ['Question 2?', 'kickoff', 'c_03']
    ])
  })

  it('[R-KICK-05] the combined prompt lists section ids, existing concepts and the whole text', async () => {
    await writeFiles(dir, { 'concepts/core.md': conceptText({ id: 'c_01', title: 'Core' }) })
    const { router, calls } = fakeRouter({ wiki_compiler: () => JSON.stringify({ summaries: [], concepts: [] }) })
    const out = await extractShortDoc(dir, router, meta, 'x'.repeat(11000))
    expect(out).toEqual({ summaries: [], concepts: [] })
    const prompt = String(calls[0]!.messages[0]!.content)
    expect(prompt).toContain('Document: Engineering BsAbs (raw/paper.pdf)')
    expect(prompt).toContain('Existing framework:\n- Core [')
    expect(prompt).toContain('[s1] Intro')
    expect(prompt.match(/x+$/)![0]).toHaveLength(11000)
    expect(calls[0]!.jsonSchema).toBeTruthy()
  })

  it('[R-KICK-05] a prepared output is applied without calling the model', async () => {
    await writeFiles(dir, { 'concepts/core.md': conceptText({ id: 'c_01', title: 'Core' }) })
    const writer = new Writer(dir, new InternalWrites())
    const queue = new QueueStore(dir, writer)
    await queue.load()
    const { router, calls } = fakeRouter({})
    const output: FrameworkOutput = {
      concepts: [
        { title: 'Core', parent: null, summary: 'Core idea.' },
        { title: 'CrossMab', parent: 'Core', summary: 'Domain swap.', question: 'Why CrossMab?' }
      ]
    }
    await runFramework({ root: dir, writer, router, queue, now: () => NOW }, meta, 'text', output)
    expect(calls).toEqual([])
    const { concepts } = await readConceptFiles(dir)
    expect(concepts.find((c) => c.slug === 'crossmab')).toMatchObject({ id: 'c_02', parent_id: 'c_01', status: 'blind_spot' })
    expect(queue.all().map((q) => [q.question, q.source, q.parent_concept_id])).toEqual([['Why CrossMab?', 'kickoff', 'c_02']])
  })
})
