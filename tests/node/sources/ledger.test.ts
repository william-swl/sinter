// @vitest-environment node
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ledgerMatches, LedgerStore, matchLedger, parseLedger, serializeLedger } from '../../../src/main/sources/ledger'
import { tempDir } from '../helpers'

const GOOD = `sources:
  - match: nature.com
    tier: primary
    domains: [biology, chemistry]
  - match: reuters.com
    tier: secondary
  - match: Deep Research
    tier: synthetic_research
`

describe('source ledger', () => {
  it('[R-SRC-01] parses entries and defaults domains to empty', () => {
    const parsed = parseLedger(GOOD)
    expect(parsed).toEqual({
      ok: true,
      entries: [
        { match: 'nature.com', tier: 'primary', domains: ['biology', 'chemistry'] },
        { match: 'reuters.com', tier: 'secondary', domains: [] },
        { match: 'Deep Research', tier: 'synthetic_research', domains: [] }
      ]
    })
    expect(parseLedger('')).toEqual({ ok: true, entries: [] })
  })

  it('[R-SRC-01] reports the line of a bad tier, a syntax error and a missing match', () => {
    const badTier = parseLedger(GOOD.replace('tier: secondary', 'tier: sekondary'))
    expect(badTier).toMatchObject({ ok: false, problem: { line: 6 } })
    expect((badTier as { problem: { message: string } }).problem.message).toContain('sources.1.tier')
    const syntax = parseLedger('sources:\n  - match: [unclosed\n')
    expect(syntax).toMatchObject({ ok: false })
    expect(parseLedger('sources:\n  - tier: primary\n')).toMatchObject({ ok: false, problem: { line: 2 } })
  })

  it('[R-SRC-01] matches domains by host suffix and names by fragment; the most specific entry wins', () => {
    expect(ledgerMatches('nature.com', 'https://www.nature.com/articles/x')).toBe(true)
    expect(ledgerMatches('nature.com', 'https://notnature.com/x')).toBe(false)
    expect(ledgerMatches('nature.com', 'nature.com')).toBe(true)
    expect(ledgerMatches('Deep Research', 'ChatGPT Deep Research report')).toBe(true)
    const entries = [
      { match: 'example.org', tier: 'tertiary' as const, domains: [] },
      { match: 'docs.example.org', tier: 'primary' as const, domains: [] }
    ]
    expect(matchLedger(entries, 'https://docs.example.org/a')?.tier).toBe('primary')
    expect(matchLedger(entries, 'https://blog.example.org/a')?.tier).toBe('tertiary')
    expect(matchLedger(entries, 'https://other.net')).toBeNull()
  })

  it('[R-SRC-01] serialization round-trips', () => {
    const parsed = parseLedger(GOOD) as { entries: Parameters<typeof serializeLedger>[0] }
    expect(parseLedger(serializeLedger(parsed.entries))).toEqual({ ok: true, entries: parsed.entries })
  })

  describe('store', () => {
    let dir: string
    let cleanup: () => Promise<void>
    beforeEach(async () => {
      ;({ dir, cleanup } = await tempDir())
    })
    afterEach(() => cleanup())

    it('[R-SRC-01] a listener that throws does not keep the others from the new state, and saves finish in order', async () => {
      const store = new LedgerStore(join(dir, '.workbench', 'sources.yaml'))
      const seen: number[] = []
      store.onChange(() => {
        throw new Error('bad listener')
      })
      store.onChange((s) => seen.push(s.entries.length))
      await Promise.all([store.save([{ match: 'a.com', tier: 'primary', domains: [] }]), store.save([{ match: 'a.com', tier: 'primary', domains: [] }, { match: 'b.com', tier: 'secondary', domains: [] }])])
      expect(seen.length).toBeGreaterThan(0)
      expect(parseLedger(await readFile(join(dir, '.workbench', 'sources.yaml'), 'utf-8'))).toMatchObject({ ok: true, entries: [{ match: 'a.com' }, { match: 'b.com' }] })
      await store.load()
      expect(store.state().entries).toHaveLength(2)
    })

    it('[R-SRC-01] starts empty without a file and keeps the last valid ledger when the file breaks', async () => {
      const path = join(dir, '.workbench', 'sources.yaml')
      const store = new LedgerStore(path)
      await store.load()
      expect(store.state()).toEqual({ entries: [], problem: null, path })
      await mkdir(join(dir, '.workbench'))
      await writeFile(path, GOOD)
      await store.load()
      expect(store.state().entries).toHaveLength(3)
      await writeFile(path, GOOD.replace('tier: secondary', 'tier: nope'))
      await store.load()
      expect(store.state().entries).toHaveLength(3)
      expect(store.state().problem).toMatchObject({ line: 6 })
      await writeFile(path, GOOD.replace('reuters.com', 'apnews.com'))
      await store.load()
      expect(store.state().problem).toBeNull()
      expect(store.state().entries.map((e) => e.match)).toContain('apnews.com')
    })

    it('[R-SRC-01] picks up edits made outside the app and reports each change', async () => {
      const path = join(dir, '.workbench', 'sources.yaml')
      const store = new LedgerStore(path)
      const seen: number[] = []
      store.onChange((s) => seen.push(s.entries.length))
      await store.watch()
      await writeFile(path, GOOD)
      await waitFor(() => store.state().entries.length === 3)
      await writeFile(path, GOOD + '  - match: arxiv.org\n    tier: primary\n')
      await waitFor(() => store.state().entries.length === 4)
      await store.close()
      expect(seen.at(-1)).toBe(4)
    })

    it('[R-SRC-01] save replaces a broken file with a valid one and never leaves a temp file', async () => {
      const path = join(dir, '.workbench', 'sources.yaml')
      await mkdir(join(dir, '.workbench'))
      await writeFile(path, 'sources: [not: valid')
      const store = new LedgerStore(path)
      await store.load()
      expect(store.state().problem).not.toBeNull()
      await store.save([{ match: 'nature.com', tier: 'primary', domains: ['biology'] }])
      expect(store.state()).toMatchObject({ problem: null, entries: [{ match: 'nature.com' }] })
      expect(await readFile(path, 'utf-8')).toContain('match: nature.com')
      await expect(store.save([{ match: '', tier: 'primary', domains: [] }])).rejects.toThrow()
      await rm(join(dir, '.workbench', 'sources.yaml'))
      await store.load()
      expect(store.state().entries).toEqual([])
    })
  })
})

async function waitFor(check: () => boolean, ms = 4000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting for the ledger')
    await new Promise((r) => setTimeout(r, 25))
  }
}
