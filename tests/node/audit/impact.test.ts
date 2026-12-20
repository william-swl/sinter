// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { acknowledgeImpact, failureConditions, readImpacts, scanImpacts, topPassages } from '../../../src/main/audit/impact'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { createClaim, readClaim, setClaimStatus } from '../../../src/main/learning/claims'
import type { ProviderRouter } from '../../../src/main/providers/router'
import { conceptText, fakeRouter, indexRawFile, tempDir, writeFiles, type Script } from '../helpers'

const CONDITION = 'A matched-expression study shows at least 30% homodimer.'
const PASSAGE = 'Under matched expression the homodimer reached 34%, above the 30% homodimer threshold.'

describe('failure conditions and passages', () => {
  it('[R-AUD-07] short abbreviations and numbers are matched; two-letter filler words are not', () => {
    expect(topPassages('AI adoption in Q1', [{ text: 'AI is used' }, { text: 'in the end' }]).map((p) => p.text)).toEqual(['AI is used'])
    expect(topPassages('of to in', [{ text: 'of to in' }])).toEqual([])
  })

  it('[R-AUD-07] reads numbered and bulleted conditions from their section only', () => {
    const body = '## Claim\n\n1. not me\n\n## Failure conditions\n\n1. First.\n2) Second.\n- Third.\n\n## Pending challenges\n\n- [ ] ch_aaaaaaaa · alternative · no\n'
    expect(failureConditions(body)).toEqual(['First.', 'Second.', 'Third.'])
    expect(failureConditions('## Claim\n\nA.\n')).toEqual([])
  })

  it('[R-AUD-07] a single Chinese character and Chinese written next to Latin text still match', () => {
    expect(topPassages('酶 活性', [{ text: '酶 is key' }, { text: 'other' }]).map((p) => p.text)).toEqual(['酶 is key'])
    expect(topPassages('AI模型 performance', [{ text: '模型 is large' }, { text: 'nothing' }]).map((p) => p.text)).toEqual(['模型 is large'])
  })

  it('[R-AUD-07] picks the passages that share the most words with the condition and drops the rest', () => {
    const passages = [{ text: 'Unrelated weather report.' }, { text: 'Homodimer reached 34% under matched expression.' }, { text: 'Matched study.' }]
    expect(topPassages('A matched study shows homodimer above 30%', passages).map((p) => p.text)).toEqual(['Homodimer reached 34% under matched expression.', 'Matched study.'])
    expect(topPassages('量子 纠缠 实验', [{ text: '量子纠缠实验的结果' }, { text: 'other' }]).map((p) => p.text)).toEqual(['量子纠缠实验的结果'])
  })
})

describe('impact scan', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let writer: Writer
  let claimId: string
  let calls: number
  let reply: { hit: boolean; anchor?: string }
  let prompts: string[] = []
  const script: Script = (req) => {
    prompts.push(String(req.messages[0]!.content))
    calls++
    return JSON.stringify(reply)
  }
  const deps = (router: ProviderRouter | null = fakeRouter({ evidence_auditor: script }).router) => ({ root: dir, writer, router, now: () => new Date('2026-12-13T11:00:00Z') })
  const makeClaim = async (over: Record<string, unknown> = {}) => {
    const made = await createClaim(dir, writer, { title: 'Knobs', claim: 'Knobs drive pairing.', failure_conditions: [CONDITION], related_raw: ['raw/b.md'], ...over })
    if (made === 'invalid') throw new Error('claim')
    return made.id
  }

  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    writer = new Writer(dir, new InternalWrites())
    calls = 0
    prompts = []
    reply = { hit: false }
    claimId = await makeClaim()
  })
  afterEach(() => cleanup())

  it('[R-AUD-07] the first scan only records what is already there and checks nothing', async () => {
    await indexRawFile(dir, 'raw/b.md', PASSAGE)
    expect(await scanImpacts(deps())).toEqual({ checked: 0, alerts: 0 })
    expect(calls).toBe(0)
    expect(await scanImpacts(deps())).toEqual({ checked: 0, alerts: 0 })
  })

  it('[R-AUD-07] new material that meets a confirmed failure condition raises the alert with its evidence, and changes nothing else', async () => {
    await scanImpacts(deps())
    const anchor = await indexRawFile(dir, 'raw/b.md', PASSAGE)
    reply = { hit: true, anchor }
    const before = await readClaim(dir, claimId)
    expect(await scanImpacts(deps())).toEqual({ checked: 1, alerts: 1 })
    const after = await readClaim(dir, claimId)
    expect(after).toMatchObject({ impact_alert: true, status: 'hypothesis', evidence_light: before.evidence_light, rigor_light: before.rigor_light, title: before.title })
    expect(after.body).toBe(before.body)
    expect(await readImpacts(dir, claimId)).toEqual([
      { condition_id: expect.any(String), condition: CONDITION, anchor, excerpt: PASSAGE, detected_at: '2026-12-13T11:00:00.000Z', acknowledged: false }
    ])
    expect(await scanImpacts(deps())).toEqual({ checked: 0, alerts: 0 })
    expect(calls).toBe(1)
    // Passages first, the condition last, so the shared part is a prefix.
    expect(prompts[0]!.indexOf('PASSAGES:')).toBeLessThan(prompts[0]!.indexOf('CONDITION:'))
  })

  it('[R-AUD-07] a record file that cannot be parsed is an error, not an empty list; only a missing file means no records', async () => {
    expect(await readImpacts(dir, claimId)).toEqual([])
    await writeFiles(dir, { [`.workbench/impacts/${claimId}.json`]: '{ not json' })
    await expect(readImpacts(dir, claimId)).rejects.toThrow()
    await expect(acknowledgeImpact({ root: dir, writer }, { id: claimId, hash: (await readClaim(dir, claimId)).hash })).rejects.toThrow()
  })

  it('[R-AUD-07] a scan never overwrites a record file it cannot read: the claim is skipped and the file stays as it was', async () => {
    await scanImpacts(deps())
    const anchor = await indexRawFile(dir, 'raw/b.md', PASSAGE)
    reply = { hit: true, anchor }
    await writeFiles(dir, { [`.workbench/impacts/${claimId}.json`]: '{ not json' })
    expect(await scanImpacts(deps())).toEqual({ checked: 0, alerts: 0 })
    expect(await readFile(join(dir, `.workbench/impacts/${claimId}.json`), 'utf-8')).toBe('{ not json')
  })

  it('[R-AUD-07] a damaged scan state stops the scan instead of starting a new baseline that would hide everything new', async () => {
    await scanImpacts(deps())
    const anchor = await indexRawFile(dir, 'raw/b.md', PASSAGE)
    reply = { hit: true, anchor }
    await writeFiles(dir, { '.workbench/impacts/state.json': '{ not json' })
    expect(await scanImpacts(deps())).toEqual({ checked: 0, alerts: 0 })
    expect(await readFile(join(dir, '.workbench/impacts/state.json'), 'utf-8')).toBe('{ not json')
  })

  it('[R-AUD-07] a raised alert and its record are committed together; a changed claim leaves the material for the next scan', async () => {
    await scanImpacts(deps())
    const anchor = await indexRawFile(dir, 'raw/b.md', PASSAGE)
    reply = { hit: true, anchor }
    const commits: string[][] = []
    const spy = new Writer(dir, new InternalWrites(), (paths) => commits.push(paths))
    expect((await scanImpacts({ ...deps(), writer: spy })).alerts).toBe(1)
    expect(commits.some((p) => p.length === 2 && p.some((f) => f.includes('impacts')) && p.some((f) => f.startsWith('claims/')))).toBe(true)
  })

  it('[R-AUD-07] a status the person set stays; the alert never rules on the claim', async () => {
    await scanImpacts(deps())
    const doc = await readClaim(dir, claimId)
    await setClaimStatus(dir, writer, { id: claimId, hash: doc.hash, status: 'supported_conditional' })
    const anchor = await indexRawFile(dir, 'raw/b.md', PASSAGE)
    reply = { hit: true, anchor }
    await scanImpacts(deps())
    expect(await readClaim(dir, claimId)).toMatchObject({ status: 'supported_conditional', impact_alert: true })
  })

  it('[R-AUD-07] no hit, an anchor the model made up, or an unrelated claim raise nothing', async () => {
    await scanImpacts(deps())
    const other = await makeClaim({ title: 'Other', related_raw: ['raw/zzz.md'] })
    const anchor = await indexRawFile(dir, 'raw/b.md', PASSAGE)
    reply = { hit: true, anchor: '[^raw/invented.pdf#p1_chunk1]' }
    expect(await scanImpacts(deps())).toMatchObject({ checked: 1, alerts: 0 })
    expect((await readClaim(dir, claimId)).impact_alert).toBe(false)
    expect((await readClaim(dir, other)).impact_alert).toBe(false)
    expect(calls).toBe(1)
    expect(anchor).toContain('raw/b.md')
  })

  it('[R-AUD-07] a claim related only through a concept is checked, and a passage unrelated to the condition is never sent', async () => {
    await writeFiles(dir, { 'concepts/kih.md': conceptText({ id: 'c_01', title: 'KiH', extra: 'related_raw: ["raw/b.md"]' }) })
    const viaConcept = await makeClaim({ title: 'Via concept', related_raw: [], related_concepts: ['c_01'] })
    await scanImpacts(deps())
    const anchor = await indexRawFile(dir, 'raw/b.md', 'A note about the weather and nothing else.')
    reply = { hit: true, anchor }
    expect(await scanImpacts(deps())).toEqual({ checked: 0, alerts: 0 })
    expect(calls).toBe(0)
    expect((await readClaim(dir, viaConcept)).impact_alert).toBe(false)
  })

  it('[R-AUD-07] a concept whose text changed is compared with the claims that cite it', async () => {
    await writeFiles(dir, { 'concepts/kih.md': conceptText({ id: 'c_01', title: 'KiH' }, 'Old text.\n') })
    const claim = await makeClaim({ title: 'Cites concept', related_raw: [], related_concepts: ['c_01'] })
    await scanImpacts(deps())
    await writeFiles(dir, { 'concepts/kih.md': conceptText({ id: 'c_01', title: 'KiH' }, `${PASSAGE}\n`) })
    reply = { hit: true, anchor: '[[kih]]' }
    expect(await scanImpacts(deps())).toMatchObject({ alerts: 1 })
    expect((await readImpacts(dir, claim))[0]).toMatchObject({ anchor: '[[kih]]', excerpt: PASSAGE })
  })

  it('[R-AUD-07] without an auditor route nothing is checked and the new material stays unchecked until one exists', async () => {
    await scanImpacts(deps())
    const anchor = await indexRawFile(dir, 'raw/b.md', PASSAGE)
    expect(await scanImpacts(deps(null))).toEqual({ checked: 0, alerts: 0 })
    expect(await scanImpacts(deps({ hasRoute: () => false } as unknown as ProviderRouter))).toEqual({ checked: 0, alerts: 0 })
    reply = { hit: true, anchor }
    expect(await scanImpacts(deps())).toEqual({ checked: 1, alerts: 1 })
  })

  it('[R-AUD-07] a concept created after the first scan is checked too', async () => {
    await scanImpacts(deps())
    await writeFiles(dir, { 'concepts/kih.md': conceptText({ id: 'c_09', title: 'KiH' }, `${PASSAGE}\n`) })
    const claim = await makeClaim({ title: 'Cites new concept', related_raw: [], related_concepts: ['c_09'] })
    reply = { hit: true, anchor: '[[kih]]' }
    expect(await scanImpacts(deps())).toMatchObject({ alerts: 1 })
    expect((await readImpacts(dir, claim))[0]).toMatchObject({ anchor: '[[kih]]' })
  })

  it('[R-AUD-07] a check that fails is logged and retried by the next scan, and does not advance the mark', async () => {
    await scanImpacts(deps())
    const anchor = await indexRawFile(dir, 'raw/b.md', PASSAGE)
    const logged: unknown[][] = []
    const broken = fakeRouter({ evidence_auditor: () => 'not json' }).router
    const result = await scanImpacts({ ...deps(broken), logger: { log: (...a: unknown[]) => void logged.push(a), flush: async () => {} } as never })
    expect(result).toEqual({ checked: 1, alerts: 0 })
    expect(logged[0]).toEqual(['error.caught', expect.objectContaining({ where: 'audit.impact' })])
    reply = { hit: true, anchor }
    expect(await scanImpacts(deps())).toEqual({ checked: 1, alerts: 1 })
  })

  it('[R-AUD-07] acknowledging is one commit: both files change together or neither does', async () => {
    await scanImpacts(deps())
    const anchor = await indexRawFile(dir, 'raw/b.md', PASSAGE)
    reply = { hit: true, anchor }
    await scanImpacts(deps())
    const doc = await readClaim(dir, claimId)
    const commits: number[] = []
    const spy = { commit: (changes: unknown[], meta: unknown) => (commits.push(changes.length), writer.commit(changes as never, meta as never)) } as unknown as Writer
    expect(await acknowledgeImpact({ root: dir, writer: spy }, { id: claimId, hash: doc.hash })).toBe('ok')
    expect(commits).toEqual([2])
    expect((await readImpacts(dir, claimId)).every((r) => r.acknowledged)).toBe(true)
  })

  it('[R-AUD-07] acknowledging clears the alert, keeps the record, and the same hit is never raised again', async () => {
    await scanImpacts(deps())
    const anchor = await indexRawFile(dir, 'raw/b.md', PASSAGE)
    reply = { hit: true, anchor }
    await scanImpacts(deps())
    const doc = await readClaim(dir, claimId)
    expect(await acknowledgeImpact({ root: dir, writer }, { id: claimId, hash: 'stale' })).toBe('conflict')
    expect(await acknowledgeImpact({ root: dir, writer }, { id: 'nope', hash: doc.hash })).toBe('invalid')
    expect(await acknowledgeImpact({ root: dir, writer }, { id: claimId, hash: doc.hash })).toBe('ok')
    expect((await readClaim(dir, claimId)).impact_alert).toBe(false)
    expect((await readImpacts(dir, claimId))[0]!.acknowledged).toBe(true)
    await indexRawFile(dir, 'raw/c.md', PASSAGE, { chunkId: 's1_chunk2' })
    await scanImpacts(deps())
    expect(await readImpacts(dir, claimId)).toHaveLength(1)
  })
})
