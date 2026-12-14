// @vitest-environment node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { InternalWrites, sha256 } from '../../../src/main/fs/internal-writes'
import { VersionConflict, Writer } from '../../../src/main/fs/writer'
import { cacheIdFor, cachePath, listMetas } from '../../../src/main/ingest/cache'
import { readJudgements } from '../../../src/main/sources/judgements'
import { LedgerStore } from '../../../src/main/sources/ledger'
import { saveFetchedRaw, SourcesService } from '../../../src/main/sources/service'
import type { LinkResult } from '../../../src/shared/sources'
import { tempDir } from '../helpers'

const REPORT = '# Deep Research\n\nKnobs drive pairing: [Nature](https://doi.example/10.1/x) and https://blog.example/knobs.\n\n## References\n\n1. https://arxiv.example/pdf/1.pdf\n'

describe('sources service', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let writer: Writer
  let ledger: LedgerStore
  let requests: string[]
  let progress: LinkResult[][]
  let saved: { name: string; bytes: Buffer }[]
  let service: SourcesService

  async function index(file: string, text: string) {
    const id = cacheIdFor(sha256(Buffer.from(text)))
    await mkdir(join(dir, cachePath(id)), { recursive: true })
    await writeFile(join(dir, cachePath(id, 'text.md')), text)
    await writeFile(
      join(dir, cachePath(id, 'meta.json')),
      JSON.stringify({ id, source: file, aliases: [], sha256: sha256(Buffer.from(text)), kind: 'text', mode: 'plain', title: 'Deep Research', sections: [], created_at: 't' })
    )
    return id
  }

  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    writer = new Writer(dir, new InternalWrites())
    ledger = new LedgerStore(join(dir, 'ledger', 'sources.yaml'))
    await ledger.save([{ match: 'Deep Research', tier: 'synthetic_research', domains: [] }])
    requests = []
    progress = []
    saved = []
    service = new SourcesService({
      root: dir,
      writer,
      ledger,
      saveRaw: async (name, bytes) => {
        saved.push({ name, bytes })
        return `raw/${name}`
      },
      emitLinks: (p) => progress.push(p.results),
      network: {
        fetch: async (url) => {
          requests.push(url)
          return url.includes('doi.example') ? new Response(null, { status: 302, headers: { location: 'https://publisher.example/x' } }) : new Response('<html>ok</html>', { status: 200 })
        },
        resolveHost: async () => ['93.184.216.34']
      },
      now: () => new Date('2026-12-13T10:00:00Z')
    })
    await index('raw/report.md', REPORT)
  })
  afterEach(() => cleanup())

  it('[R-SRC-02] a file matched by the ledger shows that tier; a manual choice replaces it and survives re-reading', async () => {
    expect((await service.info('raw/report.md')).resolved).toMatchObject({ tier: 'synthetic_research', tier_by: 'ledger', ledger_match: 'Deep Research' })
    const after = await service.setJudgement('raw/report.md', { tier: 'tertiary', doubts: ['hint_only'], domain: 'law' })
    expect(after.resolved).toMatchObject({ tier: 'tertiary', tier_by: 'manual', doubts: ['hint_only'] })
    expect((await service.info('raw/report.md')).resolved.tier_by).toBe('manual')
    await expect(service.setJudgement('raw/report.md', { tier: 'platinum' })).rejects.toThrow()
    await expect(service.setJudgement('raw/report.md', { origin_url: 'https://evil.example' })).rejects.toThrow()
    await expect(service.info('raw/missing.md')).rejects.toThrow('not been indexed')
  })

  it('[R-SRC-04] listing links is local: it makes no request', async () => {
    const links = await service.links('raw/report.md')
    expect(links.map((l) => l.url)).toEqual(['https://doi.example/10.1/x', 'https://blog.example/knobs', 'https://arxiv.example/pdf/1.pdf'])
    await service.links('raw/report.md')
    expect(requests).toEqual([])
    expect(progress).toEqual([])
  })

  it('[R-SRC-05] fetching asks only for the selected links that belong to the report', async () => {
    const out = await service.fetchLinks('raw/report.md', ['https://blog.example/knobs', 'https://attacker.example/steal', 'http://127.0.0.1/x', 'not a url'])
    expect(requests).toEqual(['https://blog.example/knobs'])
    expect(out.map((r) => [r.url, r.state])).toEqual([['https://blog.example/knobs', 'done']])
    expect(await service.fetchLinks('raw/report.md', [])).toHaveLength(1)
    expect(requests).toHaveLength(1)
  })

  it('[R-SRC-05] one request carries at most 20 links, and saving a fetched page only stores the bytes', async () => {
    const many = Array.from({ length: 21 }, (_, i) => `https://blog.example/${i}`)
    await expect(service.fetchLinks('raw/report.md', many)).rejects.toThrow('At most 20')
    expect(requests).toEqual([])
    const w = new Writer(dir, new InternalWrites())
    expect(await saveFetchedRaw(dir, w, 'p.html', Buffer.from('<p>x</p>'))).toBe('raw/p.html')
    expect(await saveFetchedRaw(dir, w, 'p.html', Buffer.from('<p>y</p>'))).toBe('raw/p (2).html')
    expect((await listMetas(dir)).map((m) => m.source)).not.toContain('raw/p.html')
  })

  it('[R-SRC-05] a fetched page is saved, remembers its origin and report, and is judged by the ledger entry for its site', async () => {
    await ledger.save([{ match: 'blog.example', tier: 'tertiary', domains: [] }])
    await service.fetchLinks('raw/report.md', ['https://blog.example/knobs'])
    expect(saved.map((s) => s.name)).toEqual(['blog-example-knobs.md'])
    const id = cacheIdFor(sha256(saved[0]!.bytes))
    expect((await readJudgements(dir)).items[id]).toMatchObject({ origin_url: 'https://blog.example/knobs', via_report: 'raw/report.md' })
    await index('raw/blog-example-knobs.md', saved[0]!.bytes.toString('utf-8'))
    expect((await service.info('raw/blog-example-knobs.md')).resolved).toMatchObject({ tier: 'tertiary', tier_by: 'ledger', ledger_match: 'blog.example' })
  })

  it('[R-SRC-05] a cross-site redirect becomes a new, unselected candidate that may then be fetched on request', async () => {
    const out = await service.fetchLinks('raw/report.md', ['https://doi.example/10.1/x'])
    expect(out[0]).toMatchObject({ state: 'cross_site', candidate: 'https://publisher.example/x' })
    expect(requests).toEqual(['https://doi.example/10.1/x'])
    const links = await service.links('raw/report.md')
    expect(links.at(-1)).toEqual({ url: 'https://publisher.example/x', kind: 'web', places: [] })
    await service.fetchLinks('raw/report.md', ['https://publisher.example/x'])
    expect(requests).toEqual(['https://doi.example/10.1/x', 'https://publisher.example/x'])
  })

  it('[R-SRC-05] two reports fetched one after the other keep their own progress and `via_report`', async () => {
    await index('raw/second.md', '# Second\n\nSee https://other.example/page.\n')
    await service.fetchLinks('raw/report.md', ['https://blog.example/knobs'])
    const reportRuns = progress.length
    await service.fetchLinks('raw/second.md', ['https://other.example/page'])
    expect(progress.slice(reportRuns).every((r) => r.every((x) => x.url === 'https://other.example/page'))).toBe(true)
    const items = Object.values((await readJudgements(dir)).items)
    expect(items.map((i) => i.via_report).sort()).toEqual(['raw/report.md', 'raw/second.md'])
  })

  it('[R-SRC-05] two fetches that pick the same free name at once both succeed under different names', async () => {
    let conflicts = 0
    const flaky = { commit: async (c: never, m: never) => (conflicts++ === 0 ? Promise.reject(new VersionConflict('raw/p.html')) : writer.commit(c, m)) } as unknown as Writer
    expect(await saveFetchedRaw(dir, flaky, 'p.html', Buffer.from('<p>x</p>'))).toBe('raw/p.html')
    expect(conflicts).toBe(2)
    const hopeless = { commit: async () => Promise.reject(new VersionConflict('raw/q.html')) } as unknown as Writer
    await expect(saveFetchedRaw(dir, hopeless, 'q.html', Buffer.from('x'))).rejects.toBeInstanceOf(VersionConflict)
  })

  it('[R-SRC-05] after dispose nothing is requested or written', async () => {
    service.dispose()
    expect(await service.fetchLinks('raw/report.md', ['https://blog.example/knobs'])).toEqual([])
    expect(requests).toEqual([])
    expect(saved).toEqual([])
    await expect(readFile(join(dir, '.workbench/source_judgements.json'))).rejects.toThrow()
  })
})
