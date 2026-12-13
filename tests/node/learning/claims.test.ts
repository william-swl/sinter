// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claimSections } from '../../../src/main/fs/claims'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { createClaim, readClaim, setClaimStatus, updateClaim } from '../../../src/main/learning/claims'
import { tempDir } from '../helpers'

const now = () => new Date('2026-12-13T12:00:00Z')

describe('claim lifecycle', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let writer: Writer
  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    writer = new Writer(dir, new InternalWrites())
  })
  afterEach(() => cleanup())

  const input = {
    title: 'Knobs drive pairing',
    claim: 'Knob-into-hole mutations are the main reason heavy chains pair.',
    scope: 'IgG1 with CH3 mutations only.',
    evidence: ['The CH3 interface forms a knob and a cavity. [^raw/01.pdf#p3_chunk2]'],
    failure_conditions: ['A matched study shows ≥ 30% homodimer.'],
    related_concepts: ['c_01'],
    related_raw: [' raw/01.pdf ', '']
  }

  it('[R-CLM-04] creates a hypothesis with pending evidence and untested rigor, in the four-part layout', async () => {
    const made = await createClaim(dir, writer, input, now)
    if (made === 'invalid') throw new Error('invalid')
    expect(made.file).toBe('claims/knobs-drive-pairing.md')
    const doc = await readClaim(dir, made.id)
    expect(doc).toMatchObject({
      title: 'Knobs drive pairing',
      status: 'hypothesis',
      related_concepts: ['c_01'],
      related_raw: ['raw/01.pdf'],
      evidence_light: 'pending',
      rigor_light: 'untested',
      impact_alert: false,
      updated_at: '2026-12-13T12:00:00.000Z'
    })
    expect(made.id).toMatch(/^cl_[0-9A-Z]{26}$/)
    expect(claimSections(doc.body)).toEqual({
      Claim: 'Knob-into-hole mutations are the main reason heavy chains pair.\n\nScope: IgG1 with CH3 mutations only.',
      Evidence: '- The CH3 interface forms a knob and a cavity. [^raw/01.pdf#p3_chunk2]',
      'Failure conditions': '1. A matched study shows ≥ 30% homodimer.',
      'Pending challenges': ''
    })
  })

  it('[R-CLM-04] refuses anything that tries to set the status, a light or the alert, and empty wording', async () => {
    for (const extra of [{ status: 'supported_conditional' }, { evidence_light: 'green' }, { rigor_light: 'verified' }, { impact_alert: true }, { id: 'cl_x' }]) {
      expect(await createClaim(dir, writer, { ...input, ...extra }, now)).toBe('invalid')
    }
    expect(await createClaim(dir, writer, { ...input, claim: '  ' }, now)).toBe('invalid')
    expect(await createClaim(dir, writer, { ...input, title: '' }, now)).toBe('invalid')
    expect(await createClaim(dir, writer, { ...input, failure_conditions: Array(21).fill('x') }, now)).toBe('invalid')
  })

  it('[R-CLM-04] two claims with the same title get different files', async () => {
    const a = await createClaim(dir, writer, input, now)
    const b = await createClaim(dir, writer, input, now)
    expect([a, b].map((x) => (x === 'invalid' ? x : x.file))).toEqual(['claims/knobs-drive-pairing.md', 'claims/knobs-drive-pairing-2.md'])
  })

  it('[R-CLM-04] editing the words keeps status and lights; a stale hash is a conflict', async () => {
    const made = (await createClaim(dir, writer, input, now)) as { id: string; file: string }
    const doc = await readClaim(dir, made.id)
    expect(await setClaimStatus(dir, writer, { id: made.id, hash: doc.hash, status: 'contested' }, now)).toBe('ok')
    const fresh = await readClaim(dir, made.id)
    const outcome = await updateClaim(dir, writer, { id: made.id, hash: fresh.hash, title: 'Knobs matter', body: fresh.body + 'More.\n', related_concepts: [], related_raw: ['raw/02.pdf'] }, now)
    expect(outcome).toBe('ok')
    const after = await readClaim(dir, made.id)
    expect(after).toMatchObject({ title: 'Knobs matter', status: 'contested', evidence_light: 'pending', related_raw: ['raw/02.pdf'] })
    expect(after.body).toContain('More.')
    expect(await updateClaim(dir, writer, { id: made.id, hash: doc.hash, title: 'x', body: '', related_concepts: [], related_raw: [] }, now)).toBe('conflict')
    expect(await updateClaim(dir, writer, { id: made.id, hash: after.hash, title: 'x', body: '', related_concepts: [], related_raw: [], status: 'falsified' }, now)).toBe('invalid')
    expect((await readClaim(dir, made.id)).status).toBe('contested')
  })

  it('[R-CLM-04] only the status command changes the status, and only to a claim status', async () => {
    const made = (await createClaim(dir, writer, input, now)) as { id: string; file: string }
    const { hash } = await readClaim(dir, made.id)
    for (const status of ['mastered', 'green', '']) expect(await setClaimStatus(dir, writer, { id: made.id, hash, status }, now)).toBe('invalid')
    expect(await setClaimStatus(dir, writer, { id: 'cl_missing', hash, status: 'contested' }, now)).toBe('conflict')
    expect(await setClaimStatus(dir, writer, { id: made.id, hash: 'stale', status: 'contested' }, now)).toBe('conflict')
    expect(await setClaimStatus(dir, writer, { id: made.id, hash, status: 'falsified' }, now)).toBe('ok')
    expect((await readClaim(dir, made.id)).status).toBe('falsified')
    expect(await readFile(join(dir, made.file), 'utf-8')).toContain('status: falsified')
    await expect(readClaim(dir, 'cl_missing')).rejects.toThrow('Missing claim')
  })
})
