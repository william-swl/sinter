// @vitest-environment node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AUDIT_DEBOUNCE_MS, AuditService, claimAuditText } from '../../../src/main/audit/service'
import { readAudit } from '../../../src/main/audit/evidence'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { createClaim, readClaim, updateClaim } from '../../../src/main/learning/claims'
import type { ProviderRouter } from '../../../src/main/providers/router'
import type { LedgerEntry } from '../../../src/shared/sources'
import { conceptText, eventually, fakeRouter, indexRawFile, tempDir, writeFiles, type Script } from '../helpers'

describe('audit service', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let writer: Writer
  let anchor: string
  let ledger: LedgerEntry[]
  let claimId: string
  let calls: number
  let verdict: 'supported' | 'unsupported'
  let router: ProviderRouter | null
  let service: AuditService

  const script: Script = () => {
    calls++
    return JSON.stringify({ statements: [{ text: 'The CH3 interface forms a knob and a cavity.', citations: [anchor], verdict, supporting: verdict === 'supported' ? [anchor] : [], reason: '' }] })
  }
  const build = (extra: Record<string, Script> = {}) => {
    router = fakeRouter({ evidence_auditor: script, ...extra }).router
  }

  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    writer = new Writer(dir, new InternalWrites())
    anchor = await indexRawFile(dir, 'raw/a.md', 'The CH3 interface forms a knob and a cavity.', { title: 'Paper' })
    ledger = [{ match: 'Paper', tier: 'primary', domains: [] }]
    calls = 0
    verdict = 'supported'
    build()
    const made = await createClaim(dir, writer, { title: 'Knobs', claim: 'The CH3 interface forms a knob and a cavity.', evidence: [`The CH3 interface forms a knob and a cavity. ${anchor}`], failure_conditions: [] })
    if (made === 'invalid') throw new Error('claim')
    claimId = made.id
    service = new AuditService({ root: dir, writer, router: () => router, ledger: () => ledger, now: () => new Date('2026-12-13T10:00:00Z'), debounceMs: 10 })
  })
  afterEach(async () => {
    service.dispose()
    await cleanup()
  })
  const light = async () => (await readClaim(dir, claimId)).evidence_light

  it('[R-AUD-05] audits a claim, stores the detail and writes the light into the claim', async () => {
    expect(await light()).toBe('pending')
    expect(await service.audit(claimId)).toBe('done')
    expect(await light()).toBe('green')
    expect((await readAudit(dir, claimId))?.light).toBe('green')
    expect(claimAuditText((await readClaim(dir, claimId)).body)).toContain(anchor)
  })

  it('[R-AUD-05] the stored result and the light it sets go into one commit', async () => {
    const commits: string[][] = []
    const real = writer.commit.bind(writer)
    writer.commit = (async (changes: { path: string }[], meta: never) => {
      commits.push(changes.map((c) => c.path))
      return real(changes as never, meta)
    }) as typeof writer.commit
    expect(await service.audit(claimId)).toBe('done')
    expect(commits.filter((c) => c.some((p) => p.includes('audit')))).toEqual([expect.arrayContaining([expect.stringContaining('audit'), expect.stringMatching(/claims\//)])])
  })

  it('[R-AUD-05] a manual re-check that fails puts the lamp back to pending instead of leaving an outdated colour', async () => {
    expect(await service.audit(claimId)).toBe('done')
    expect(await light()).toBe('green')
    build({ evidence_auditor: () => 'not json at all' })
    expect(await service.audit(claimId, true)).toBe('failed')
    expect(await light()).toBe('pending')
  })

  it('[R-AUD-05] an unchanged claim is not audited again, and writing the light does not start another audit', async () => {
    await service.audit(claimId)
    expect(await service.audit(claimId)).toBe('unchanged')
    await service.checkAll()
    await service.checkAll()
    expect(calls).toBe(1)
    expect(await service.audit(claimId, true)).toBe('done')
    expect(calls).toBe(2)
  })

  it('[R-AUD-09] a check pressed by hand goes ahead of the background sweep, which carries on afterwards', async () => {
    for (const n of ['Two', 'Three', 'Four']) await createClaim(dir, writer, { title: `Knobs ${n}`, claim: `The CH3 interface forms a knob and a cavity (${n}).`, evidence: [`The CH3 interface forms a knob and a cavity. ${anchor}`], failure_conditions: ['x'] })
    const sweep = service.checkAll()
    await new Promise((r) => setTimeout(r, 0))
    const manual = await service.audit(claimId, true)
    expect(manual).toBe('done')
    const during = calls
    await sweep
    // The sweep stopped to let the manual check run (it had not audited all four yet), then picks the rest up by itself.
    expect(during).toBeLessThan(5)
    await eventually(() => expect(calls).toBeGreaterThanOrEqual(4))
    await service.checkAll()
  })

  it('[R-AUD-05] editing the claim or changing the cited passage makes the next check re-audit; changing the source judgement only recomputes the light', async () => {
    await service.checkAll()
    expect(calls).toBe(1)
    const doc = await readClaim(dir, claimId)
    expect(await updateClaim(dir, writer, { id: claimId, hash: doc.hash, title: doc.title, body: doc.body.replace('## Failure conditions', '- Extra evidence line.\n\n## Failure conditions'), related_concepts: [], related_raw: [] })).toBe('ok')
    await service.checkAll()
    expect(calls).toBe(2)
    const sameAudited = await readClaim(dir, claimId)
    // Words outside the audited parts do not matter.
    await updateClaim(dir, writer, { id: claimId, hash: sameAudited.hash, title: sameAudited.title, body: sameAudited.body + '\nA note under challenges.\n', related_concepts: [], related_raw: [] })
    await service.checkAll()
    expect(calls).toBe(2)
    ledger = [{ match: 'Paper', tier: 'secondary', domains: [] }]
    await service.checkAll()
    expect(calls).toBe(2)
    expect(await light()).toBe('yellow')
    anchor = await indexRawFile(dir, 'raw/a.md', 'A different passage now.', { title: 'Paper' })
    await service.checkAll()
    expect(calls).toBe(3)
  })

  it('[R-AUD-05] a claim whose result became outdated is shown pending when it cannot be re-checked', async () => {
    await service.audit(claimId)
    expect(await light()).toBe('green')
    const stub = { hasRoute: () => false, modelOf: () => undefined, withSignal: () => stub } as unknown as ProviderRouter
    router = stub
    ledger = []
    await service.checkAll()
    expect(await light()).toBe('pending')
    expect(await service.audit(claimId)).toBe('unavailable')
    expect(calls).toBe(1)
  })

  it('[R-AUD-05] without any auditor route nothing is called and nothing changes', async () => {
    const none = { hasRoute: () => false, modelOf: () => undefined, withSignal: () => none } as unknown as ProviderRouter
    router = none
    await service.checkAll()
    expect(await service.audit(claimId)).toBe('unavailable')
    expect(calls).toBe(0)
    expect(await light()).toBe('pending')
    router = null
    expect(await service.audit(claimId)).toBe('unavailable')
    await service.checkAll()
  })

  it('[R-AUD-05] a result is dropped when the claim changed while the model was working', async () => {
    build({
      evidence_auditor: async () => {
        const doc = await readClaim(dir, claimId)
        await updateClaim(dir, writer, { id: claimId, hash: doc.hash, title: doc.title, body: doc.body + '- Changed meanwhile.\n', related_concepts: [], related_raw: [] })
        return JSON.stringify({ statements: [{ text: 'x', citations: [anchor], verdict: 'supported', supporting: [anchor], reason: '' }] })
      }
    })
    expect(await service.audit(claimId)).toBe('discarded')
    expect(await readAudit(dir, claimId)).toBeNull()
    expect(await light()).toBe('pending')
  })

  it('[R-AUD-05] a stored audit that cannot be read is reported as damaged and can be replaced by a new run', async () => {
    build()
    await mkdir(join(dir, '.workbench/audits'), { recursive: true })
    await writeFile(join(dir, '.workbench/audits', `${claimId}.json`), '{ broken')
    expect(await service.status(claimId)).toMatchObject({ audit: null, current: false, corrupt: true })
    expect(await service.audit(claimId, true)).toBe('done')
    expect(await service.status(claimId)).toMatchObject({ current: true })
    expect((await service.status(claimId)).corrupt).toBeUndefined()
  })

  it('[R-AUD-05] a failed audit is not retried automatically, only on request', async () => {
    build({ evidence_auditor: () => 'not json at all' })
    expect(await service.audit(claimId)).toBe('failed')
    await service.checkAll()
    await service.checkAll()
    expect(await readAudit(dir, claimId)).toBeNull()
    build()
    expect(await service.audit(claimId, true)).toBe('done')
  })

  it('[R-AUD-05] concepts are audited too, but their files are never rewritten', async () => {
    await writeFiles(dir, { 'concepts/kih.md': conceptText({ id: 'c_01', title: 'KiH' }, `The CH3 interface forms a knob and a cavity. ${anchor}\n`) })
    const before = await readFile(join(dir, 'concepts/kih.md'), 'utf-8')
    expect(await service.audit('c_01')).toBe('done')
    expect((await readAudit(dir, 'c_01'))?.target_kind).toBe('concept')
    expect(await readFile(join(dir, 'concepts/kih.md'), 'utf-8')).toBe(before)
    expect(await service.audit('c_missing')).toBe('discarded')
  })

  it('[R-AUD-05] a concept is only re-checked in the background after the person audited it once; status reports whether the result is current', async () => {
    await writeFiles(dir, { 'concepts/kih.md': conceptText({ id: 'c_01', title: 'KiH' }, `The CH3 interface forms a knob and a cavity. ${anchor}\n`) })
    await service.checkAll()
    expect(await readAudit(dir, 'c_01')).toBeNull()
    expect(await service.status('c_01')).toMatchObject({ audit: null, current: false, configured: true })
    await service.audit('c_01')
    expect(await service.status('c_01')).toMatchObject({ current: true, configured: true })
    await writeFiles(dir, { 'concepts/kih.md': conceptText({ id: 'c_01', title: 'KiH' }, `Reworded. ${anchor}\n`) })
    expect((await service.status('c_01')).current).toBe(false)
    const before = calls
    await service.checkAll()
    expect(calls).toBe(before + 1)
    expect((await service.status('c_01')).current).toBe(true)
  })

  it('[R-AUD-05] disposing the service stops a model call that is still running', async () => {
    build({ evidence_auditor: () => new Promise<string>(() => {}) })
    const running = service.audit(claimId)
    await new Promise((r) => setTimeout(r, 50))
    service.dispose()
    expect(await running).not.toBe('done')
    expect(await light()).toBe('pending')
  })

  it('[R-AUD-05] the default quiet window is a minute, so one compile does not cascade into audits', () => {
    expect(AUDIT_DEBOUNCE_MS).toBe(60_000)
  })

  it('[R-AUD-05] schedule runs one debounced check; dispose stops it', async () => {
    service.schedule()
    service.schedule()
    await new Promise((r) => setTimeout(r, 400))
    expect(calls).toBe(1)
    service.dispose()
    service.schedule()
    await writeFile(join(dir, 'x.txt'), '')
    await new Promise((r) => setTimeout(r, 100))
    expect(calls).toBe(1)
  })
})
