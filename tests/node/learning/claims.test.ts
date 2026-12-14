// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claimSections } from '../../../src/main/fs/claims'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { VersionConflict, Writer } from '../../../src/main/fs/writer'
import { createClaim, readClaim, setClaimStatus, updateClaim } from '../../../src/main/learning/claims'
import { mkdir, writeFile } from 'node:fs/promises'
import { sha256 } from '../../../src/main/fs/internal-writes'
import { cacheIdFor, cachePath } from '../../../src/main/ingest/cache'
import { draftClaim } from '../../../src/main/learning/claims'
import { fakeRouter, tempDir } from '../helpers'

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

  it('[R-CLM-04] a create that loses the race for a file name tries the next name', async () => {
    let first = true
    const flaky = { commit: async (c: never, m: never) => (first ? ((first = false), Promise.reject(new VersionConflict('x'))) : writer.commit(c, m)) } as unknown as Writer
    const made = await createClaim(dir, flaky, input, now)
    expect(made === 'invalid' ? made : made.file).toBe('claims/knobs-drive-pairing.md')
    const always = { commit: async () => Promise.reject(new VersionConflict('x')) } as unknown as Writer
    await expect(createClaim(dir, always, input, now)).rejects.toBeInstanceOf(VersionConflict)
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

  describe('draft', () => {
    const text = 'The CH3 interface forms a knob and a cavity.'
    async function indexRaw() {
      const raw = Buffer.from(`# T\n\n${text}\n`)
      const id = cacheIdFor(sha256(raw))
      const start = raw.toString().indexOf(text)
      await mkdir(join(dir, 'raw'), { recursive: true })
      await writeFile(join(dir, 'raw/a.md'), raw)
      await mkdir(join(dir, cachePath(id)), { recursive: true })
      await writeFile(join(dir, cachePath(id, 'text.md')), raw.toString())
      await writeFile(
        join(dir, cachePath(id, 'meta.json')),
        JSON.stringify({
          id,
          source: 'raw/a.md',
          aliases: [],
          sha256: sha256(raw),
          kind: 'text',
          mode: 'plain',
          title: 'T',
          sections: [],
          chunks: [{ id: 's1_chunk2', section_id: 's1', page: null, start, end: start + text.length, kind: 'paragraph', fingerprint: sha256(text).slice(0, 16) }],
          created_at: 't'
        })
      )
    }
    const model = (reply: unknown) => fakeRouter({ wiki_compiler: () => JSON.stringify(reply) })

    it('[R-CLM-05] returns wording suggestions and takes evidence only from the text’s own valid citations', async () => {
      await indexRaw()
      const { router, calls } = model({ title: 'Knob and cavity', claim: 'The CH3 interface pairs by shape.', scope: 'IgG1', failure_conditions: ['A shape-blind design pairs as well.'], evidence: ['[^raw/invented.pdf#p1_chunk1]'] })
      const draft = await draftClaim(dir, router, { origin: 'reply', text: `${text} [^raw/a.md#s1_chunk2] and a stale one [^raw/gone.pdf#p9_chunk1].` })
      expect(draft).toEqual({
        title: 'Knob and cavity',
        claim: 'The CH3 interface pairs by shape.',
        scope: 'IgG1',
        failure_conditions: ['A shape-blind design pairs as well.'],
        evidence: ['[^raw/a.md#s1_chunk2]'],
        related_raw: ['raw/a.md'],
        unresolved: ['[^raw/gone.pdf#p9_chunk1]']
      })
      expect(calls).toHaveLength(1)
      expect(calls[0]!.taskType).toBe('wiki_compiler')
      expect(JSON.stringify(calls[0]!.messages)).toContain('Origin: reply')
    })

    it('[R-CLM-05] writes nothing and rejects empty or oversized input and malformed model output', async () => {
      const { router } = model({ title: 'x', claim: 'y' })
      expect((await draftClaim(dir, router, { origin: 'command', text: 'Anything' })).failure_conditions).toEqual([])
      await expect(draftClaim(dir, router, { origin: 'command', text: '   ' })).rejects.toThrow()
      await expect(draftClaim(dir, router, { origin: 'nope', text: 'x' })).rejects.toThrow()
      await expect(draftClaim(dir, router, { origin: 'command', text: 'x'.repeat(8001) })).rejects.toThrow()
      const bad = model({ nonsense: true }).router
      await expect(draftClaim(dir, bad, { origin: 'command', text: 'Anything' })).rejects.toThrow()
      await expect(readFile(join(dir, 'claims'))).rejects.toThrow()
    })
  })
})
