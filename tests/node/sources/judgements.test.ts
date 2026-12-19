// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { independentSources, isSynthetic, patchJudgement, readJudgements, readJudgementsChecked, resolveSource } from '../../../src/main/sources/judgements'
import type { LedgerEntry } from '../../../src/shared/sources'
import { tempDir } from '../helpers'

const ledger: LedgerEntry[] = [
  { match: 'nature.com', tier: 'primary', domains: ['biology', 'chemistry'] },
  { match: 'reuters.com', tier: 'secondary', domains: [] }
]
const j = (over: Record<string, unknown> = {}) =>
  ({ tier: null, inferred_tier: null, domain: null, out_of_domain: false, doubts: [], note: '', origin_url: null, via_report: null, updated_at: 't', ...over }) as never

describe('source judgement', () => {
  it('[R-SRC-02] a manual tier beats the ledger, and the ledger beats a model guess', () => {
    const identities = ['https://www.nature.com/articles/x']
    expect(resolveSource({ judgement: j({ tier: 'secondary', inferred_tier: 'tertiary' }), ledger, identities })).toMatchObject({ tier: 'secondary', tier_by: 'manual', ledger_match: 'nature.com' })
    expect(resolveSource({ judgement: j({ inferred_tier: 'tertiary' }), ledger, identities })).toMatchObject({ tier: 'primary', tier_by: 'ledger' })
    expect(resolveSource({ judgement: j({ inferred_tier: 'tertiary' }), ledger, identities: [] })).toMatchObject({ tier: 'tertiary', tier_by: 'model', needs_verification: false })
  })

  it('[R-SRC-02] an undecided source is unverified, not trusted', () => {
    expect(resolveSource({ judgement: null, ledger, identities: ['https://unknown.example'] })).toMatchObject({ tier: null, tier_by: 'none', needs_verification: true, out_of_domain: false, doubts: [] })
  })

  it('[R-SRC-02] the recorded origin is matched against the ledger before other identities', () => {
    const r = resolveSource({ judgement: j({ origin_url: 'https://www.reuters.com/a' }), ledger, identities: ['https://www.nature.com/x'] })
    expect(r).toMatchObject({ tier: 'secondary', ledger_match: 'reuters.com' })
  })

  it('[R-SRC-02] a paper outside the ledger’s authorized domains, or marked by hand, is out of domain', () => {
    const id = ['https://nature.com/a']
    expect(resolveSource({ judgement: j({ domain: 'law' }), ledger, identities: id }).out_of_domain).toBe(true)
    expect(resolveSource({ judgement: j({ domain: 'Biology' }), ledger, identities: id }).out_of_domain).toBe(false)
    expect(resolveSource({ judgement: j({ domain: 'law' }), ledger, identities: ['https://reuters.com/a'] }).out_of_domain).toBe(false)
    expect(resolveSource({ judgement: j({ out_of_domain: true }), ledger, identities: ['https://reuters.com/a'] }).out_of_domain).toBe(true)
  })

  it('[R-SRC-02] doubts and the note come straight from the judgement', () => {
    const r = resolveSource({ judgement: j({ doubts: ['data_missing', 'hint_only'], note: 'figures missing' }), ledger, identities: [] })
    expect(r).toMatchObject({ doubts: ['data_missing', 'hint_only'], note: 'figures missing' })
  })

  it('[R-SRC-03] AI reports and chats never count as independent sources, and pages from one site count once', () => {
    const item = (id: string, tier: Parameters<typeof isSynthetic>[0], origin: string | null) => ({ id, resolved: { tier, judgement: origin ? j({ origin_url: origin }) : null } })
    expect(isSynthetic('synthetic_research')).toBe(true)
    expect(isSynthetic('synthetic_dialogue')).toBe(true)
    expect(isSynthetic('primary')).toBe(false)
    expect(isSynthetic(null)).toBe(false)
    expect(
      independentSources([
        item('c_report', 'synthetic_research', null),
        item('c_chat', 'synthetic_dialogue', null),
        item('c_a', 'primary', 'https://www.nature.com/articles/1'),
        item('c_b', 'primary', 'https://nature.com/articles/2'),
        item('c_c', 'secondary', 'https://reuters.com/x'),
        item('c_d', null, null),
        item('c_e', 'tertiary', null)
      ])
    ).toBe(4)
  })

  describe('storage', () => {
    let dir: string
    let cleanup: () => Promise<void>
    beforeEach(async () => {
      ;({ dir, cleanup } = await tempDir())
    })
    afterEach(() => cleanup())

    it('[R-SRC-02] patches merge, persist per cache id and drop back to nothing when cleared', async () => {
      const writer = new Writer(dir, new InternalWrites())
      const now = () => new Date('2026-12-13T09:00:00Z')
      expect(await readJudgements(dir)).toEqual({ version: 1, items: {} })
      await patchJudgement(writer, dir, 'c_a', { tier: 'secondary', doubts: ['data_missing'] }, now)
      await patchJudgement(writer, dir, 'c_a', { note: 'hint' }, now)
      await patchJudgement(writer, dir, 'c_b', { domain: 'law' }, now)
      const file = await readJudgements(dir)
      expect(file.items.c_a).toMatchObject({ tier: 'secondary', doubts: ['data_missing'], note: 'hint', updated_at: '2026-12-13T09:00:00.000Z' })
      expect(Object.keys(file.items).sort()).toEqual(['c_a', 'c_b'])
      await patchJudgement(writer, dir, 'c_a', { tier: null, doubts: [], note: '' }, now)
      expect(Object.keys((await readJudgements(dir)).items)).toEqual(['c_b'])
    })

    it('[R-SRC-02] a damaged file reads as empty instead of blocking the project', async () => {
      const { writeFile, mkdir } = await import('node:fs/promises')
      await mkdir(`${dir}/.workbench`, { recursive: true })
      await writeFile(`${dir}/.workbench/source_judgements.json`, '{broken')
      expect(await readJudgements(dir)).toEqual({ version: 1, items: {} })
    })

    it('[R-SRC-02] a missing judgement file is normal, a broken one is reported as a problem', async () => {
      const { writeFile, mkdir } = await import('node:fs/promises')
      expect((await readJudgementsChecked(dir)).problem).toBe(false)
      await mkdir(`${dir}/.workbench`, { recursive: true })
      await writeFile(`${dir}/.workbench/source_judgements.json`, '{broken')
      expect(await readJudgementsChecked(dir)).toMatchObject({ file: { items: {} }, problem: true })
    })
  })
})
