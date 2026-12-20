// @vitest-environment node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveCitations } from '../../src/main/ingest/citations'
import { metaFor } from '../../src/main/ingest/cache'
import { xlsxToIndex } from '../../src/main/ingest/xlsx'
import { makeXlsx } from '../fixtures/make-xlsx'
import { GlobalProviders } from '../../src/main/providers/global-config'
import { acquireLock, WorkspaceLockedError } from '../../src/main/workspace/lock'
import { snippet } from '../../src/main/workspace/search'
import { sha256 } from '../../src/main/fs/internal-writes'
import { tempDir, writeFiles } from './helpers'

let dir: string
let cleanup: () => Promise<void>
beforeEach(async () => void ({ dir, cleanup } = await tempDir()))
afterEach(() => cleanup())

describe('0.1.23 phase A', () => {
  it('[R-ING-14] a source ingested again after it changed is checked against the newest cache, not the one it replaced', async () => {
    const body = 'The CH3 interface forms a knob into hole.'
    const make = (bytes: string, created: string) => {
      const id = sha256(bytes).slice(0, 16)
      return {
        id, source: 'raw/p.pdf', aliases: [], sha256: sha256(bytes), kind: 'pdf', mode: 'text', title: 'P', pages: 1, vision_pages: [], page_routes: [],
        chunks: [{ id: 'p1_chunk1', section_id: 's1', page: 1, start: 0, end: body.length, kind: 'paragraph', fingerprint: sha256(body).slice(0, 16) }],
        parser_version: 2, sections: [{ id: 's1', title: 'I', start: 0, end: body.length, summary: '' }], kickoff_done: true, created_at: created
      }
    }
    const old = make('old bytes', '2026-12-01T00:00:00Z')
    const fresh = make('new bytes', '2026-12-02T00:00:00Z')
    await writeFiles(dir, {
      'raw/p.pdf': 'new bytes',
      [`.workbench/raw_cache/${old.id}/meta.json`]: JSON.stringify(old), [`.workbench/raw_cache/${old.id}/text.md`]: body,
      [`.workbench/raw_cache/${fresh.id}/meta.json`]: JSON.stringify(fresh), [`.workbench/raw_cache/${fresh.id}/text.md`]: body
    })
    const [c] = await resolveCitations(dir, '[^raw/p.pdf#p1_chunk1]')
    expect(c!.status).toBe('valid')
    expect(metaFor([old, fresh] as never, 'raw/p.pdf')!.id).toBe(fresh.id)
  })

  it('[R-PROV-17] settings changed at the same moment all stay: each starts from the file the previous one wrote', async () => {
    const globals = new GlobalProviders(join(dir, 'providers.yaml'))
    await globals.load()
    await Promise.all(['a', 'b', 'c', 'd'].map((id) => globals.update((cfg) => ({ ...cfg, providers: { ...cfg.providers, [id]: { type: 'cli', command: id } } }))))
    const { config } = await globals.load()
    expect(['a', 'b', 'c', 'd'].every((id) => id in config.providers)).toBe(true)
  })

  it('[R-FS-03] a lock from before host names were written is checked for a live process on this computer', async () => {
    await mkdir(join(dir, '.workbench'), { recursive: true })
    await writeFile(join(dir, '.workbench/lock'), JSON.stringify({ pid: 5 }))
    await expect(acquireLock(dir, { pid: 10, hostname: 'home', isAlive: () => true })).rejects.toBeInstanceOf(WorkspaceLockedError)
    await acquireLock(dir, { pid: 10, hostname: 'home', isAlive: () => false })
    expect(JSON.parse(await readFile(join(dir, '.workbench/lock'), 'utf-8')).pid).toBe(10)
  })

  it('[R-DESK-17] a match reports where it is in the original text even when folding changed the length', () => {
    const text = 'ﬁﬁﬁﬁ intro. The mispairing rate.'
    const s = snippet(text, 'mispairing')!
    expect(text.slice(s.from, s.from + 'mispairing'.length)).toBe('mispairing')
    expect(s.at).toBeGreaterThan(s.from)
  })

  it('[R-ING-17] a sheet with a very long name still gets chunk ids within 80 characters, and two long names stay apart', async () => {
    const long = (tail: string) => `${'Quarterly results by region '.repeat(3)}${tail}`.slice(0, 31)
    const names = [long('A'), `${long('B')}`.padEnd(31, 'x')]
    const cells = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, r) => [`A${r + 1}`, { v: r === 0 ? 'Head' : `v${r}` }]))
    const book = await makeXlsx(names.map((name) => ({ name, cells: cells(30) })))
    const index = await xlsxToIndex(book)
    expect(index.chunks.length).toBeGreaterThan(0)
    for (const c of index.chunks) expect(c.id.length).toBeLessThanOrEqual(80)
    expect(new Set(index.chunks.map((c) => c.id)).size).toBe(index.chunks.length)
  })
})
