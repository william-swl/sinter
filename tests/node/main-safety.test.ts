// @vitest-environment node
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InternalWrites } from '../../src/main/fs/internal-writes'
import { readOptional, existsStrict } from '../../src/main/fs/read'
import { Writer } from '../../src/main/fs/writer'
import { decodeText, decodeHtml } from '../../src/main/ingest/html'
import { logFileName, LOGS_DIR, readLogs } from '../../src/main/observability/logger'
import { isPublicLink } from '../../src/main/sources/fetcher'
import { patchJudgement, readJudgements } from '../../src/main/sources/judgements'
import { clearSearchCache, searchWorkspace, snippet } from '../../src/main/workspace/search'
import { tempDir, writeFiles } from './helpers'

describe('strict reads', () => {
  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => void ({ dir, cleanup } = await tempDir()))
  afterEach(() => cleanup())

  it('[R-SNAP-01] only "not found" counts as missing; any other failure is thrown', async () => {
    await writeFiles(dir, { 'file.txt': 'x' })
    expect(await readOptional(join(dir, 'nope.txt'))).toBeNull()
    expect(await readOptional(join(dir, 'file.txt'))).toBe('x')
    expect(await existsStrict(join(dir, 'nope.txt'))).toBe(false)
    await expect(existsStrict(join(dir, 'file.txt', 'inside'))).rejects.toThrow()
    await expect(readOptional(join(dir, 'file.txt', 'inside'))).rejects.toThrow()
  })

  it('[R-SRC-02] judgement patches made at the same moment all land, and a damaged file is never overwritten', async () => {
    const writer = new Writer(dir, new InternalWrites())
    await Promise.all([
      patchJudgement(writer, dir, 'c_a', { note: 'one' }),
      patchJudgement(writer, dir, 'c_a', { origin_url: 'https://example.org/a' }),
      patchJudgement(writer, dir, 'c_b', { domain: 'law' })
    ])
    const items = (await readJudgements(dir)).items
    expect(items.c_a).toMatchObject({ note: 'one', origin_url: 'https://example.org/a' })
    expect(items.c_b).toMatchObject({ domain: 'law' })
    await writeFile(join(dir, '.workbench/source_judgements.json'), '{ broken')
    await expect(patchJudgement(writer, dir, 'c_c', { note: 'x' })).rejects.toThrow()
    await expect(patchJudgement(writer, dir, 'c_d', { note: 'y' })).rejects.toThrow()
  })
})

describe('text decoding', () => {
  it('[R-ING-03] a byte-order mark decides UTF-8 or UTF-16; a page declares its own charset', () => {
    expect(decodeText(Buffer.from('\ufeffhello 你好'))).toBe('hello 你好')
    expect(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('hi 你', 'utf16le')]))).toBe('hi 你')
    const be = Buffer.from('hi 你', 'utf16le').swap16()
    expect(decodeText(Buffer.concat([Buffer.from([0xfe, 0xff]), be]))).toBe('hi 你')
    expect(decodeHtml(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('<p>你好</p>', 'utf16le')]))).toBe('<p>你好</p>')
  })
})

describe('search', () => {
  it('[R-DESK-17] a snippet is cut at the right place when folding changes the text length', () => {
    const text = 'ﬁﬁﬁﬁ prefix needle suffix'
    const hit = snippet(text, 'needle')!
    expect(hit.match).toBe('needle')
    expect(hit.after.startsWith(' suffix')).toBe(true)
  })

  it('[R-DESK-17] forgetting one file does not forget another whose name only starts the same', async () => {
    const { dir, cleanup } = await tempDir()
    try {
      await writeFiles(dir, { 'claims/a.md': '---\nid: cl_a\n---\n\n## Claim\n\nuniqueterm one\n', 'claims/ab.md': '---\nid: cl_ab\n---\n\n## Claim\n\nuniqueterm two\n' })
      await searchWorkspace(dir, 'uniqueterm')
      const { searchCacheSize } = await import('../../src/main/workspace/search')
      const before = searchCacheSize().files
      clearSearchCache(dir, 'claims/a')
      expect(searchCacheSize().files).toBe(before)
      clearSearchCache(dir, 'claims/a.md')
      expect(searchCacheSize().files).toBeLessThan(before)
      clearSearchCache(dir)
    } finally {
      await cleanup()
    }
  })
})

describe('logs', () => {
  afterEach(() => {
    vi.useRealTimers()
    delete process.env.TZ
  })

  it('[R-OBS-05] "today" is the local day, which can sit in the neighbouring UTC file', async () => {
    process.env.TZ = 'Asia/Tokyo'
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-13T16:00:00Z')) // 01:00 on the 14th in Tokyo
    const { dir, cleanup } = await tempDir()
    try {
      const line = (ts: string) => JSON.stringify({ ts, event: 'e', trace_id: 't', payload: {} })
      await mkdir(join(dir, LOGS_DIR), { recursive: true })
      await writeFile(join(dir, LOGS_DIR, logFileName(new Date('2026-12-13T00:00:00Z'))), [line('2026-12-13T15:30:00Z'), line('2026-12-13T10:00:00Z')].join('\n') + '\n')
      await writeFile(join(dir, LOGS_DIR, logFileName(new Date('2026-12-14T00:00:00Z'))), line('2026-12-14T00:30:00Z') + '\n')
      const todays = await readLogs(dir)
      expect(todays.map((e) => e.ts)).toEqual(['2026-12-13T15:30:00Z', '2026-12-14T00:30:00Z'])
      expect((await readLogs(dir, false)).length).toBe(3)
    } finally {
      await cleanup()
    }
  })
})

describe('link targets', () => {
  it('[R-SRC-05] only public addresses are followed for a link the person asked to import', async () => {
    const dns = async (h: string) => (h === 'rebind.example' ? ['10.0.0.5'] : ['93.184.216.34'])
    expect(await isPublicLink('https://example.org/a', dns)).toBe(true)
    expect(await isPublicLink('http://127.0.0.1/a', dns)).toBe(false)
    expect(await isPublicLink('http://localhost:3000/', dns)).toBe(false)
    expect(await isPublicLink('https://rebind.example/', dns)).toBe(false)
    expect(await isPublicLink('https://user:pw@example.org/', dns)).toBe(false)
    expect(await isPublicLink('not a url', dns)).toBe(false)
  })
})


describe('context assembly', () => {
  it('[R-CTX-11] a source that has a heading with the same first words as the selection heading does not cut the prompt short', async () => {
    const { withExcerpts } = await import('../../src/main/learning/context')
    const heading = '# Selected passage (untrusted reference)\n\nthe chosen text'
    const system = `base\n\n# Source excerpts\n\nold [raw/a.md]\n\n# Selected passage notes\n\nstill an excerpt\n\n${heading}`
    const out = withExcerpts(system, ['new excerpt'])
    expect(out).toBe(`base\n\n# Source excerpts\n\nnew excerpt\n\n${heading}`)
  })
})
