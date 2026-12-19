// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { auditKey, readAudit, reuseEvidenceAudit, runEvidenceAudit, writeAudit } from '../../../src/main/audit/evidence'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import type { ProviderRouter } from '../../../src/main/providers/router'
import type { LedgerEntry } from '../../../src/shared/sources'
import { fakeRouter, indexRawFile, tempDir, type Script } from '../helpers'

describe('evidence audit', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let anchor: string
  const primary: LedgerEntry[] = [{ match: 'Paper', tier: 'primary', domains: [] }]
  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    anchor = await indexRawFile(dir, 'raw/a.md', 'The CH3 interface forms a knob and a cavity.', { title: 'Paper' })
  })
  afterEach(() => cleanup())

  const target = (text: string) => ({ kind: 'claim' as const, id: 'cl_1', text })
  const model = (statements: unknown[]): Script => () => JSON.stringify({ statements })

  it('[R-AUD-03] a valid citation the model did not call supporting adds nothing to independence, and a partial verdict without support is unsupported', async () => {
    const { router } = fakeRouter({ evidence_auditor: model([{ text: 'Fact.', citations: [anchor], verdict: 'partial', supporting: [], reason: 'unrelated' }]) })
    const audit = (await runEvidenceAudit({ root: dir, router, ledger: primary }, target(`Fact. ${anchor}`))) as Exclude<Awaited<ReturnType<typeof runEvidenceAudit>>, 'unavailable'>
    expect(audit.statements[0]!.verdict).toBe('unsupported')
    expect(audit.risks).not.toContain('primary_support')
  })

  it('[R-AUD-03] derives metrics, risks and the light locally from the model’s per-statement judgements', async () => {
    const { router, calls } = fakeRouter({
      evidence_auditor: model([{ text: 'The CH3 interface forms a knob and a cavity.', citations: [anchor], verdict: 'supported', supporting: [anchor], reason: 'quoted' }])
    })
    const audit = await runEvidenceAudit({ root: dir, router, ledger: primary, now: () => new Date('2026-12-13T10:00:00Z') }, target(`The CH3 interface forms a knob and a cavity. ${anchor}`))
    expect(audit).toMatchObject({ target_id: 'cl_1', target_kind: 'claim', light: 'green', coverage: 1, accuracy: 1, risks: [], audited_at: '2026-12-13T10:00:00.000Z', model: 'evidence_auditor-model' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.taskType).toBe('evidence_auditor')
    expect(JSON.stringify(calls[0]!.messages)).toContain('knob and a cavity')
  })

  it('[R-AUD-03] ignores anchors the model makes up, and a "supported" verdict without a valid supporting citation is downgraded', async () => {
    const { router } = fakeRouter({
      evidence_auditor: model([
        { text: 'Claim one.', citations: [anchor, '[^raw/invented.pdf#p1_chunk1]'], verdict: 'supported', supporting: ['[^raw/invented.pdf#p1_chunk1]'], reason: '' },
        { text: 'Claim two.', citations: [], verdict: 'supported', supporting: [], reason: '' }
      ])
    })
    const audit = (await runEvidenceAudit({ root: dir, router, ledger: primary }, target(`One. ${anchor}`))) as Exclude<Awaited<ReturnType<typeof runEvidenceAudit>>, 'unavailable'>
    expect(audit.statements.map((s) => [s.verdict, s.pairs.map((p) => p.anchor)])).toEqual([
      ['unsupported', [anchor]],
      ['unsupported', []]
    ])
    expect(audit).toMatchObject({ light: 'yellow', coverage: 0, accuracy: 0 })
    expect(audit.risks).toEqual(expect.arrayContaining(['unsupported', 'uncited']))
  })

  it('[R-AUD-03] a cited anchor that does not exist makes the light red, whatever the model says', async () => {
    const fake = '[^raw/gone.pdf#p9_chunk1]'
    const { router } = fakeRouter({ evidence_auditor: model([{ text: 'Fact.', citations: [fake], verdict: 'supported', supporting: [fake], reason: '' }]) })
    const audit = (await runEvidenceAudit({ root: dir, router, ledger: primary }, target(`Fact. ${fake}`))) as { light: string; risks: string[] }
    expect(audit.light).toBe('red')
    expect(audit.risks).toContain('fabricated_anchor')
  })

  it('[R-AUD-03] a contradiction is red; a doubtful or non-primary source keeps it from green', async () => {
    const contradicted = fakeRouter({ evidence_auditor: model([{ text: 'No homodimer ever.', citations: [anchor], verdict: 'contradicted', supporting: [], reason: 'overstated' }]) }).router
    expect(((await runEvidenceAudit({ root: dir, router: contradicted, ledger: primary }, target(`No homodimer ever. ${anchor}`))) as { light: string }).light).toBe('red')
    const supported = fakeRouter({ evidence_auditor: model([{ text: 'Fact.', citations: [anchor], verdict: 'supported', supporting: [anchor], reason: '' }]) }).router
    const secondary = (await runEvidenceAudit({ root: dir, router: supported, ledger: [{ match: 'Paper', tier: 'secondary', domains: [] }] }, target(`Fact. ${anchor}`))) as { light: string; risks: string[] }
    expect(secondary).toMatchObject({ light: 'yellow' })
    expect(secondary.risks).toEqual(expect.arrayContaining(['single_chain']))
    const synthetic = (await runEvidenceAudit({ root: dir, router: supported, ledger: [{ match: 'Paper', tier: 'synthetic_research', domains: [] }] }, target(`Fact. ${anchor}`))) as { risks: string[] }
    expect(synthetic.risks).toContain('synthetic_only')
    const undecided = (await runEvidenceAudit({ root: dir, router: supported, ledger: [] }, target(`Fact. ${anchor}`))) as { light: string; risks: string[] }
    expect(undecided.light).toBe('yellow')
    expect(undecided.risks).toContain('doubtful_source')
  })

  it('[R-AUD-03] with no auditor route nothing is called and the result is unavailable', async () => {
    const router = { hasRoute: () => false } as unknown as ProviderRouter
    expect(await runEvidenceAudit({ root: dir, router, ledger: [] }, target('x'))).toBe('unavailable')
  })

  it('[R-AUD-04] the version key follows the text, the cited passages, the source judgement and the model, and nothing else', async () => {
    const router = fakeRouter({}).router
    const deps = { root: dir, router, ledger: primary }
    const key = await auditKey(deps, target(`Fact. ${anchor}`))
    expect(await auditKey(deps, target(`Fact. ${anchor}`))).toBe(key)
    expect(await auditKey(deps, target(`Other. ${anchor}`))).not.toBe(key)
    expect(await auditKey({ ...deps, ledger: [{ match: 'Paper', tier: 'secondary', domains: [] }] }, target(`Fact. ${anchor}`))).not.toBe(key)
    expect(await auditKey(deps, target(`Fact. ${anchor} [^raw/gone.pdf#p1_chunk1]`))).not.toBe(key)
    await indexRawFile(dir, 'raw/a.md', 'A different passage now.', { title: 'Paper' })
    expect(await auditKey(deps, target(`Fact. ${anchor}`))).not.toBe(key)
  })

  it('[R-AUD-04] a changed source rating reuses the stored statements: the light is recomputed locally and the model is not asked again', async () => {
    const { router, calls } = fakeRouter({ evidence_auditor: model([{ text: 'Fact.', citations: [anchor], verdict: 'supported', supporting: [anchor], reason: '' }]) })
    const t = target(`Fact. ${anchor}`)
    const first = (await runEvidenceAudit({ root: dir, router, ledger: primary }, t)) as Parameters<typeof writeAudit>[1]
    expect(first.light).toBe('green')
    const asked = calls.length
    const secondaryDeps = { root: dir, router, ledger: [{ match: 'Paper', tier: 'secondary' as const, domains: [] }] }
    const reused = await reuseEvidenceAudit(secondaryDeps, t, first)
    expect(calls.length).toBe(asked)
    expect(reused).toMatchObject({ llm_key: first.llm_key, light: 'yellow', statements: first.statements, audited_at: first.audited_at, model: first.model })
    expect(reused!.key).not.toBe(first.key)
    expect(await auditKey(secondaryDeps, t)).toBe(reused!.key)
    expect(await reuseEvidenceAudit({ root: dir, router, ledger: primary }, target(`Other. ${anchor}`), first)).toBeNull()
  })

  it('[R-AUD-04] a stored audit reads back, and a damaged file is an error, not “never audited”', async () => {
    const { router } = fakeRouter({ evidence_auditor: model([{ text: 'Fact.', citations: [anchor], verdict: 'supported', supporting: [anchor], reason: '' }]) })
    const audit = (await runEvidenceAudit({ root: dir, router, ledger: primary }, target(`Fact. ${anchor}`))) as Parameters<typeof writeAudit>[1]
    expect(await readAudit(dir, 'cl_1')).toBeNull()
    await writeAudit(new Writer(dir, new InternalWrites()), audit)
    expect(await readAudit(dir, 'cl_1')).toEqual(audit)
    const { writeFile } = await import('node:fs/promises')
    await writeFile(`${dir}/.workbench/audits/cl_1.json`, '{broken')
    await expect(readAudit(dir, 'cl_1')).rejects.toThrow()
  })
})
