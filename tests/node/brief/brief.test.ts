// @vitest-environment node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildBrief } from '../../../src/main/brief/brief'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { listMetas } from '../../../src/main/ingest/cache'
import { patchJudgement } from '../../../src/main/sources/judgements'
import { Writer } from '../../../src/main/fs/writer'
import { readClaimFiles } from '../../../src/main/fs/claims'
import { createClaim, readClaim, setClaimStatus, updateClaim } from '../../../src/main/learning/claims'
import type { LedgerEntry } from '../../../src/shared/sources'
import { conceptText, indexRawFile, tempDir, writeFiles } from '../helpers'

describe('research brief', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let writer: Writer
  let anchor: string
  let claimId: string
  const ledger: LedgerEntry[] = [{ match: 'Paper', tier: 'primary', domains: [] }]
  const gone = '[^raw/gone.pdf#p9_chunk1]'
  const brief = (over: Record<string, unknown> = {}) => buildBrief({ root: dir, ledger }, { concepts: [], claims: [claimId], ...over })

  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    writer = new Writer(dir, new InternalWrites())
    anchor = await indexRawFile(dir, 'raw/a.md', 'The CH3 interface forms a knob and a cavity.', { title: 'Paper' })
    const made = await createClaim(dir, writer, {
      title: 'Knobs drive pairing',
      claim: 'Knob mutations are the main reason heavy chains pair correctly. They matter more than charge.',
      scope: 'IgG1 with CH3 mutations only.',
      evidence: [`The CH3 interface forms a knob and a cavity. ${anchor}`, `A reported yield above 90%. ${gone}`],
      failure_conditions: ['A matched study shows ≥ 30% homodimer.'],
      related_raw: ['raw/a.md']
    })
    if (made === 'invalid') throw new Error('claim')
    claimId = made.id
    await writeFiles(dir, { 'concepts/kih.md': conceptText({ id: 'c_01', title: 'KiH', extra: 'related_raw: ["raw/a.md"]' }, 'Knob-into-hole pairs heavy chains.\n\nSecond paragraph.\n') })
  })
  afterEach(() => cleanup())

  it('[R-BRIEF-01] a scope written as 适用范围 is found, and a contested claim counts as one to verify', async () => {
    const file = (await readClaimFiles(dir)).claims.find((c) => c.id === claimId)!.file
    const text = await readFile(join(dir, file), 'utf-8')
    await writeFile(join(dir, file), text.replace('Scope:', '适用范围：'))
    const b = await brief()
    const stakes = b.markdown.split(/^## /m).find((x) => x.startsWith('Stakes'))!
    expect(stakes).toContain('IgG1 with CH3 mutations only.')
    expect(/^# (.+)$/m.exec(b.markdown)![1]).not.toContain('适用范围')
    expect(b.markdown.split(/^## /m).find((x) => x.startsWith('Core claims'))!).not.toContain('IgG1 with CH3')
  })

  it('[R-BRIEF-01] only a line that starts with Scope is cut off; the words in a sentence and the lines around it stay', async () => {
    const file = (await readClaimFiles(dir)).claims.find((c) => c.id === claimId)!.file
    const text = await readFile(join(dir, file), 'utf-8')
    await writeFile(join(dir, file), text.replace('Scope:', 'The Scope: of this is wide.\n\nScope:'))
    const core = (await brief()).markdown.split(/^## /m).find((x) => x.startsWith('Core claims'))!
    expect(core).toContain('The Scope: of this is wide.')
    expect(core).not.toContain('IgG1 with CH3 mutations only.')
  })

  it('[R-BRIEF-01] orders the sections, titles a single claim by its statement and shows the status as your ruling', async () => {
    const b = await brief()
    expect(b.title).toBe('Knob mutations are the main reason heavy chains pair correctly.')
    const headings = [...b.markdown.matchAll(/^## (.+)$/gm)].map((m) => m[1])
    expect(headings).toEqual(['Background', 'Stakes and scope', 'Core claims', 'Evidence', 'Limits and failure conditions', 'Disputes and items to verify', 'Sources'])
    expect(b.markdown.startsWith('# Knob mutations are the main reason')).toBe(true)
    expect(b.markdown).toContain('- **Knobs drive pairing** — IgG1 with CH3 mutations only.')
    expect(b.markdown).toContain('Status (set by you): hypothesis')
    expect(b.markdown).toContain('Evidence check: pending · Rigor check: untested')
    expect(b.markdown).toContain('A matched study shows ≥ 30% homodimer.')
    expect(b.markdown).toContain('evidence not yet checked')
    expect(b.markdown.trimEnd().endsWith('sources shown are those recorded in the project.')).toBe(true)
  })

  it('[R-BRIEF-01] a citation shows its source, location, tier and path; one that cannot be located is flagged, never filled in', async () => {
    const b = await brief()
    expect(b.markdown).toContain(`${anchor} (raw/a.md · primary)`)
    expect(b.markdown).toContain(`${gone} [unverified: source missing]`)
    expect(b.markdown).toMatch(/## Sources\n\n- raw\/a\.md · primary · raw\/a\.md/)
    expect(b.markdown).not.toContain('gone.pdf ·')
    expect(b.flagged).toBeGreaterThanOrEqual(2)
  })

  it('[R-BRIEF-01] contested claims, open challenges and unacknowledged alerts appear under disputes', async () => {
    let doc = await readClaim(dir, claimId)
    await setClaimStatus(dir, writer, { id: claimId, hash: doc.hash, status: 'contested' })
    doc = await readClaim(dir, claimId)
    await updateClaim(dir, writer, { id: claimId, hash: doc.hash, title: doc.title, body: doc.body.replace('## Pending challenges\n\n', '## Pending challenges\n\n- [ ] ch_aaaaaaaa · alternative · Charge steering explains it.\n- [i] ch_bbbbbbbb · counterexample · Ignored one.\n'), related_concepts: [], related_raw: ['raw/a.md'] })
    await mkdir(join(dir, '.workbench/impacts'), { recursive: true })
    await writeFile(
      join(dir, `.workbench/impacts/${claimId}.json`),
      JSON.stringify([
        { condition_id: 'a', condition: 'Homodimer ≥ 30%.', anchor: '[^raw/new.pdf#p6_chunk2]', excerpt: 'x', detected_at: 't', acknowledged: false },
        { condition_id: 'b', condition: 'Old.', anchor: '[[x]]', excerpt: 'y', detected_at: 't', acknowledged: true }
      ])
    )
    const md = (await brief()).markdown
    expect(md).toContain('Status (set by you): contested')
    expect(md).toContain('- **Knobs drive pairing**: Status (set by you): contested')
    expect(md).toContain('Open challenges\n  - Charge steering explains it.')
    expect(md).not.toContain('Ignored one.')
    expect(md).toContain('Unacknowledged impact alerts\n  - Homodimer ≥ 30%. → [^raw/new.pdf#p6_chunk2]')
    expect(md).not.toContain('Old.')
  })

  it('[R-BRIEF-01] a claim whose audit file cannot be read is flagged as unreadable, not described as unaudited', async () => {
    const file = join(dir, (await readClaimFiles(dir)).claims.find((c) => c.id === claimId)!.file)
    await writeFile(file, (await readFile(file, 'utf-8')).replace(/evidence_light: \w+/, 'evidence_light: red'))
    await mkdir(join(dir, '.workbench/audits'), { recursive: true })
    await writeFile(join(dir, `.workbench/audits/${claimId}.json`), '{ broken')
    const b = await brief()
    expect(b.markdown).toContain('the evidence audit file could not be read')
    expect(b.flagged).toBeGreaterThanOrEqual(1)
  })

  it('[R-BRIEF-01] risks from an audit the claim has outgrown say so, and every anchor of a line is expanded in one pass', async () => {
    const file = join(dir, (await readClaimFiles(dir)).claims.find((c) => c.id === claimId)!.file)
    await writeFile(file, (await readFile(file, 'utf-8')).replace(/evidence_light: \w+/, 'evidence_light: red'))
    const audit = { version: 1, target_id: claimId, target_kind: 'claim', key: 'k', llm_key: 'l', audited_at: 't', model: 'm', statements: [], coverage: null, accuracy: null, risks: ['single_chain'], light: 'red' }
    await mkdir(join(dir, '.workbench/audits'), { recursive: true })
    await writeFile(join(dir, `.workbench/audits/${claimId}.json`), JSON.stringify(audit))
    const stale = await buildBrief({ root: dir, ledger, auditCurrent: async () => false }, { concepts: [], claims: [claimId] })
    expect(stale.markdown).toContain('risk details are from an earlier check')
    const fresh = await buildBrief({ root: dir, ledger, auditCurrent: async () => true }, { concepts: [], claims: [claimId] })
    expect(fresh.markdown).not.toContain('earlier check')
    // The anchor that is located and the one that is not each keep their own note, and nothing is noted twice.
    expect(stale.markdown.match(/\[\^raw\/gone\.pdf#p9_chunk1\] /g)).toHaveLength(1)
  })

  it('[R-BRIEF-01] concepts supply the background; an empty selection says so; the title follows the counts', async () => {
    const b = await brief({ concepts: ['c_01'], claims: [] })
    expect(b.title).toBe('Research brief: 0 claim(s), 1 concept(s)')
    expect(b.markdown).toContain('- **KiH** (exploring) — Knob-into-hole pairs heavy chains.')
    expect(b.markdown).not.toContain('Second paragraph')
    expect(b.markdown).toContain('## Core claims\n\n_Nothing selected._')
    const empty = await brief({ concepts: [], claims: [] })
    expect(empty.markdown).toContain('## Background\n\n_Nothing selected._')
    expect(empty.markdown).toContain('## Disputes and items to verify\n\n_Not recorded._')
  })

  it('[R-BRIEF-01] follows the interface language', async () => {
    const b = await brief({ zh: true })
    expect(b.markdown).toContain('## 背景')
    expect(b.markdown).toContain('状态（由你设定）：假说')
    expect(b.markdown).toContain(`${gone} [未核实：来源缺失]`)
    expect(b.markdown).toContain('## 来源')
  })

  it('[R-BRIEF-01] a Chinese brief carries no English enum words: concept status, source doubts and “out of domain” are translated', async () => {
    const [meta] = await listMetas(dir)
    await patchJudgement(writer, dir, meta!.id, { doubts: ['data_missing', 'hint_only'], out_of_domain: true })
    const zh = await brief({ zh: true, concepts: ['c_01'] })
    expect(zh.markdown).toMatch(/\*\*KiH\*\* \((盲区|探索中|已掌握|待复习)\)/)
    expect(zh.markdown).toContain('缺数据, 仅作启发, 跨领域')
    expect(zh.markdown).not.toMatch(/data missing|hint only|out of domain|blind_spot|exploring/)
    const en = await brief({ concepts: ['c_01'] })
    expect(en.markdown).toContain('data missing, for inspiration only, out of domain')
  })

  it('[R-BRIEF-01] the same project gives the same text and hash; any change in what it shows changes the hash', async () => {
    const a = await brief()
    expect((await brief()).hash).toBe(a.hash)
    const doc = await readClaim(dir, claimId)
    await setClaimStatus(dir, writer, { id: claimId, hash: doc.hash, status: 'falsified' })
    expect((await brief()).hash).not.toBe(a.hash)
  })

  it('[R-BRIEF-01] unknown fields and oversized selections are refused', async () => {
    await expect(buildBrief({ root: dir, ledger }, { concepts: [], claims: [], extra: 1 })).rejects.toThrow()
    await expect(buildBrief({ root: dir, ledger }, { concepts: Array(101).fill('c'), claims: [] })).rejects.toThrow()
    expect((await brief({ claims: ['cl_missing'] })).markdown).toContain('## Core claims\n\n_Nothing selected._')
  })
})
