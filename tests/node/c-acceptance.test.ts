// @vitest-environment node
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claimSections } from '../../src/main/fs/claims'
import { readAudit } from '../../src/main/audit/evidence'
import { AuditService } from '../../src/main/audit/service'
import { acknowledgeImpact, readImpacts, scanImpacts } from '../../src/main/audit/impact'
import { handleChallenge, markRigorVerified, parseChallenges, runRigor } from '../../src/main/audit/rigor'
import { buildBrief } from '../../src/main/brief/brief'
import { InternalWrites } from '../../src/main/fs/internal-writes'
import { Writer } from '../../src/main/fs/writer'
import { listMetas } from '../../src/main/ingest/cache'
import { chunkAnchor } from '../../src/main/ingest/chunks'
import { IngestPipeline } from '../../src/main/ingest/pipeline'
import { createClaim, draftClaim, readClaim, setClaimStatus, updateClaim } from '../../src/main/learning/claims'
import { QueueStore } from '../../src/main/learning/queue-store'
import { LedgerStore } from '../../src/main/sources/ledger'
import { SourcesService } from '../../src/main/sources/service'
import { makeDocx } from '../fixtures/make-docx'
import { fakeRouter, tempDir, writeFiles, type Script } from './helpers'

/**
 * R-ACC-C: the whole of stage C, offline: a Deep Research report is imported, two chosen links are fetched,
 * a claim is drafted and created by a person, audited, challenged, hit by new evidence, ruled on and exported.
 */
describe('stage C acceptance (offline)', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let writer: Writer
  let queue: QueueStore
  let ledger: LedgerStore
  let requests: string[]

  const summaries: Script = (req) => JSON.stringify({ summaries: [...String(req.messages[0]!.content).matchAll(/\[(s\d+)\]/g)].map((m) => ({ id: m[1], summary: `Summary of ${m[1]}` })) })
  const withFamilies = <T extends object>(router: T, adversarial: string | undefined, compiler: string | undefined): T => {
    ;(router as unknown as { family: (t: string) => string | undefined }).family = (t) => (t === 'adversarial_auditor' ? adversarial : compiler)
    return router
  }
  const PAPER = '<html><head><title>Pairing study</title></head><body><article><h1>Pairing study</h1><p>The CH3 interface forms a knob and a cavity that steer heavy chains to pair.</p></article></body></html>'

  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    writer = new Writer(dir, new InternalWrites())
    queue = new QueueStore(dir, writer)
    ledger = new LedgerStore(join(dir, 'ledger', 'sources.yaml'))
    await ledger.save([{ match: 'journal.example', tier: 'primary', domains: [] }])
    requests = []
  })
  afterEach(() => cleanup())

  it('[R-AUD-08] report → chosen links → claim → evidence light → rigor → new evidence → ruling → brief', async () => {
    // 1 · Ingest the report and an Office file next to it.
    const pipeline = new IngestPipeline({
      root: dir,
      writer,
      router: () => fakeRouter({ raw_router: summaries, wiki_compiler: () => JSON.stringify({ concepts: [], questions: [] }) }).router,
      kickoff: async () => {},
      onStatus: () => {},
      onIndexed: () => {},
      office: { soffice: null }
    })
    await writeFiles(dir, {
      'raw/report.md': '# Deep Research\n\nKnob mutations drive heavy-chain pairing ([study](https://journal.example/pairing)) and see https://blog.example/opinion.\n\n## References\n\n1. https://journal.example/pairing\n',
      'raw/notes.docx': await makeDocx([{ style: 'Heading1', text: 'Notes' }, { text: 'Lab notes on pairing.' }])
    })
    pipeline.enqueue('raw/report.md')
    pipeline.enqueue('raw/notes.docx')
    await pipeline.whenIdle()
    expect((await listMetas(dir)).map((m) => m.source).sort()).toEqual(['raw/notes.docx', 'raw/report.md'])

    // 2 · The links are listed locally; only the chosen one is fetched, without any browser state.
    const sources = new SourcesService({
      root: dir,
      writer,
      ledger,
      emitLinks: () => {},
      saveRaw: async (name, bytes) => {
        await mkdir(join(dir, 'raw'), { recursive: true })
        await writeFiles(dir, { [`raw/${name}`]: bytes })
        pipeline.enqueue(`raw/${name}`)
        await pipeline.whenIdle()
        return `raw/${name}`
      },
      network: {
        fetch: async (url) => (requests.push(url), new Response(PAPER, { status: 200 })),
        resolveHost: async () => ['93.184.216.34']
      }
    })
    await sources.setJudgement('raw/report.md', { tier: 'synthetic_research' })
    const links = await sources.links('raw/report.md')
    expect(links.map((l) => l.url)).toEqual(['https://journal.example/pairing', 'https://blog.example/opinion'])
    expect(requests).toEqual([])
    await sources.fetchLinks('raw/report.md', ['https://journal.example/pairing'])
    expect(requests).toEqual(['https://journal.example/pairing'])
    const paper = (await listMetas(dir)).find((m) => m.source.includes('journal-example'))!
    expect((await sources.info(paper.source)).resolved).toMatchObject({ tier: 'primary', tier_by: 'ledger' })
    expect((await sources.info('raw/report.md')).resolved).toMatchObject({ tier: 'synthetic_research', tier_by: 'manual' })
    const anchor = chunkAnchor(paper.source, paper.chunks.find((c) => c.kind === 'paragraph')!)

    // 3 · A claim is drafted by the model but created only from what the person confirms.
    const drafting = fakeRouter({ wiki_compiler: () => JSON.stringify({ title: 'Knobs drive pairing', claim: 'The CH3 knob and cavity steer heavy chains to pair.', scope: 'IgG1', failure_conditions: ['A matched study shows at least 30% homodimer.', 'Never ticked.'] }) }).router
    const draft = await draftClaim(dir, drafting, { origin: 'reply', text: `The CH3 interface forms a knob and a cavity that steer heavy chains to pair. ${anchor}` })
    expect(draft.evidence).toEqual([anchor])
    const made = await createClaim(dir, writer, { title: draft.title, claim: draft.claim, scope: draft.scope, evidence: [`The CH3 interface forms a knob and a cavity that steer heavy chains to pair. ${anchor}`], failure_conditions: [draft.failure_conditions[0]], related_raw: draft.related_raw })
    if (made === 'invalid') throw new Error('claim')
    expect(await readClaim(dir, made.id)).toMatchObject({ status: 'hypothesis', evidence_light: 'pending', rigor_light: 'untested' })

    // 4 · The evidence audit turns the light green by local rules, and the model cannot make up anchors.
    const auditor = fakeRouter({ evidence_auditor: () => JSON.stringify({ statements: [{ text: 'The CH3 interface forms a knob and a cavity.', citations: [anchor, '[^raw/invented.pdf#p1_chunk1]'], verdict: 'supported', supporting: [anchor], reason: '' }] }) }).router
    const audit = new AuditService({ root: dir, writer, router: () => auditor, ledger: () => ledger.state().entries })
    expect(await audit.audit(made.id)).toBe('done')
    expect((await readClaim(dir, made.id)).evidence_light).toBe('green')
    expect((await readAudit(dir, made.id))?.statements[0]?.pairs.map((p) => p.anchor)).toEqual([anchor])

    // 5 · The rigor check is blocked for a same-family model, runs for a different one, and the person triages.
    const rigor = withFamilies(fakeRouter({ adversarial_auditor: () => JSON.stringify({ challenges: [{ kind: 'alternative', text: 'Charge steering may matter more than shape.' }, { kind: 'critical_value', text: 'Above 30% homodimer the claim fails.' }] }) }).router, 'claude', 'claude')
    expect(await runRigor({ root: dir, writer, router: rigor }, made.id)).toEqual({ outcome: 'blocked', block: 'same_family' })
    const different = withFamilies(rigor, 'gemini', 'claude')
    expect(await runRigor({ root: dir, writer, router: different }, made.id)).toEqual({ outcome: 'done', added: 2 })
    const doc = await readClaim(dir, made.id)
    const challenges = parseChallenges(claimSections(doc.body)['Pending challenges'])
    expect(await handleChallenge({ root: dir, writer, queue }, { id: made.id, hash: doc.hash, challenge_id: challenges[1]!.id, action: 'question' })).toBe('ok')
    expect(queue.all()).toHaveLength(1)
    expect(queue.all()[0]).toMatchObject({ source: 'claim_challenge', source_ref: { type: 'claim', id_or_url: made.id }, parent_concept_id: null })
    const second = await readClaim(dir, made.id)
    expect(await markRigorVerified({ root: dir, writer }, { id: made.id, hash: second.hash })).toBe('open_challenges')
    expect(await handleChallenge({ root: dir, writer, queue }, { id: made.id, hash: second.hash, challenge_id: challenges[0]!.id, action: 'ignore' })).toBe('ok')
    const third = await readClaim(dir, made.id)
    expect(await markRigorVerified({ root: dir, writer }, { id: made.id, hash: third.hash })).toBe('ok')
    expect((await readClaim(dir, made.id)).rigor_light).toBe('verified')

    // 6 · New material meeting the confirmed failure condition raises an alert and changes nothing else.
    await scanImpacts({ root: dir, writer, router: auditor }) // baseline
    const newDoc = '<html><body><article><h1>Follow-up</h1><p>Under matched expression the homodimer reached 34 percent, above the 30% homodimer threshold.</p></article></body></html>'
    await writeFiles(dir, { 'raw/followup.html': newDoc })
    pipeline.enqueue('raw/followup.html')
    await pipeline.whenIdle()
    const followup = (await listMetas(dir)).find((m) => m.source === 'raw/followup.html')!
    expect(followup.chunks.length).toBeGreaterThan(0)
    const claimFile = await readClaim(dir, made.id)
    expect(await updateClaim(dir, writer, { id: made.id, hash: claimFile.hash, title: claimFile.title, body: claimFile.body, related_concepts: [], related_raw: ['raw/followup.html'] })).toBe('ok')
    const hitAuditor = fakeRouter({ evidence_auditor: (req) => JSON.stringify({ hit: true, anchor: String(req.messages[0]!.content).match(/\[\^raw\/followup\.html#[^\]]+\]/)?.[0] }) }).router
    const outcome = await scanImpacts({ root: dir, writer, router: hitAuditor })
    expect(outcome.alerts).toBe(1)
    expect(await readClaim(dir, made.id)).toMatchObject({ impact_alert: true, status: 'hypothesis', rigor_light: 'verified' })

    // 7 · The person rules; the brief shows that ruling, the open alert and unresolved items, and exports what was previewed.
    const before = await readClaim(dir, made.id)
    expect(await setClaimStatus(dir, writer, { id: made.id, hash: before.hash, status: 'supported_conditional' })).toBe('ok')
    const brief = await buildBrief({ root: dir, ledger: ledger.state().entries }, { concepts: [], claims: [made.id], zh: false })
    expect(brief.markdown).toContain('Status (set by you): supported (conditions apply)')
    expect(brief.markdown).toContain(`${anchor} (`)
    expect(brief.markdown).toContain('Unacknowledged impact alerts')
    expect(brief.markdown).toContain('raw/journal-example-pairing.html · primary · https://journal.example/pairing')
    expect(brief.markdown).not.toContain('invented.pdf')
    expect(brief.flagged).toBeGreaterThanOrEqual(1)
    expect((await buildBrief({ root: dir, ledger: ledger.state().entries }, { concepts: [], claims: [made.id], zh: false })).hash).toBe(brief.hash)
    expect(await readImpacts(dir, made.id)).toHaveLength(1)
    const ack = await readClaim(dir, made.id)
    expect(await acknowledgeImpact({ root: dir, writer }, { id: made.id, hash: ack.hash })).toBe('ok')
    expect(await readClaim(dir, made.id)).toMatchObject({ impact_alert: false, status: 'supported_conditional' })
    expect(await readFile(join(dir, 'claims', 'knobs-drive-pairing.md'), 'utf-8')).toContain('status: supported_conditional')
  })
})
