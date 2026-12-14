// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { searchable } from '../../src/shared/search-query'
import { MAX_SEARCH_HITS } from '../../src/shared/workspace'
import { SEARCH_CACHE_FILES, clearSearchCache, searchCacheSize, searchWorkspace, snippet } from '../../src/main/workspace/search'
import { claimText, conceptText, tempDir, writeFiles } from './helpers'

describe('workspace search', () => {
  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    const text = 'Intro paragraph. The Mispairing rate rises when the knob is missing. 异源二聚体的比例随之上升。'
    await writeFiles(dir, {
      'concepts/kih.md': conceptText({ id: 'c_02', title: 'KiH' }, 'Knob-into-hole reduces MISPAIRING of heavy chains.\n'),
      'claims/knobs.md': claimText({ id: 'cl_01' }, '## Claim\n\nKnobs lower mispairing.\n'),
      'sessions/sess_01ARZ3NDEKTSV4RRFFQ69G5FAV.md': '---\nid: sess_01ARZ3NDEKTSV4RRFFQ69G5FAV\ntitle: Why mispairing?\nconcept_id: null\nquestion_id: null\nparent_session_id: null\ncreated_at: t\nsummary: ""\nsummary_final: false\nsummary_upto: null\n---\n\n### user\n<!-- sinter: {"id":"m1","at":"t1"} -->\nTell me about mispairing\n',
      '.workbench/raw_cache/abc/meta.json': JSON.stringify({ id: 'abc', source: 'raw/paper.pdf', aliases: [], sha256: 'x', kind: 'pdf', mode: 'text', title: 'Paper', vision_pages: [], page_routes: [], chunks: [{ id: 'p2_chunk1', section_id: 's1', page: 2, start: 0, end: text.length, kind: 'paragraph', fingerprint: 'f' }], parser_version: 2, sections: [{ id: 's1', title: 'Results', start: 0, end: text.length, summary: '' }], kickoff_done: true, created_at: 't' }),
      '.workbench/raw_cache/abc/text.md': text
    })
  })
  afterEach(() => cleanup())

  it('[R-DESK-17] finds a word in concepts, claims, sessions and ingested sources, ignoring case, with the source chunk and page', async () => {
    const hits = await searchWorkspace(dir, 'mispairing')
    expect(hits.map((h) => h.kind)).toEqual(['concept', 'claim', 'session', 'raw'])
    expect(hits[0]).toMatchObject({ id: 'c_02', title: 'KiH', match: 'MISPAIRING' })
    const raw = hits.at(-1)!
    expect(raw).toMatchObject({ source: 'raw/paper.pdf', chunkId: 'p2_chunk1', page: 2, match: 'Mispairing' })
    expect(raw.before.length).toBeLessThanOrEqual(40)
  })

  it('[R-DESK-17] matches any substring, including Chinese, and ignores a query that is too short or absent', async () => {
    expect((await searchWorkspace(dir, '二聚体')).map((h) => h.kind)).toEqual(['raw'])
    expect(await searchWorkspace(dir, 'm')).toEqual([])
    expect((await searchWorkspace(dir, '异')).map((h) => h.kind)).toEqual(['raw'])
    expect(searchable('异')).toBe(true)
    expect(searchable('m')).toBe(false)
    expect(searchable(' ab ')).toBe(true)
    expect(await searchWorkspace(dir, '   ')).toEqual([])
    expect(await searchWorkspace(dir, 'zzzzzz')).toEqual([])
  })

  it('[R-DESK-17] stops at the limit', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < MAX_SEARCH_HITS + 10; i++) files[`concepts/n${i}.md`] = conceptText({ id: `c_${100 + i}`, title: `N${i}` }, 'needle here\n')
    await writeFiles(dir, files)
    expect(await searchWorkspace(dir, 'needle')).toHaveLength(MAX_SEARCH_HITS)
  })

  it('[R-DESK-17] a snippet is one line around the first match', () => {
    expect(snippet('a\n\nb  needle  c', 'needle')).toMatchObject({ before: 'a b ', match: 'needle', after: ' c' })
    expect(snippet('nothing', 'needle')).toBeNull()
  })
})

describe('search read cache', () => {
  it('[R-DESK-17] is bounded to a number of files, drops what was deleted, and is emptied when the workspace goes', async () => {
    const { dir, cleanup } = await tempDir()
    try {
      const files: Record<string, string> = {}
      for (let i = 0; i < SEARCH_CACHE_FILES + 20; i++) files[`concepts/n${i}.md`] = conceptText({ id: `c_${100 + i}`, title: `N${i}` }, 'plain body\n')
      for (let i = 0; i < SEARCH_CACHE_FILES + 20; i++) files[`claims/k${i}.md`] = claimText({ id: `cl_${100 + i}` }, 'plain claim\n')
      await writeFiles(dir, files)
      await searchWorkspace(dir, 'nothing-here')
      expect(searchCacheSize().files).toBe(SEARCH_CACHE_FILES)
      clearSearchCache(dir, 'claims/k219.md')
      expect(searchCacheSize().files).toBeLessThanOrEqual(SEARCH_CACHE_FILES)
      clearSearchCache(dir)
      expect(searchCacheSize()).toEqual({ files: 0, chars: 0 })
    } finally {
      await cleanup()
    }
  })
})
