// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { challengeId, challengeLine, handleChallenge, markRigorVerified, parseChallenges, replaceSection, rigorGate, runRigor } from '../../../src/main/audit/rigor'
import { claimSections } from '../../../src/main/fs/claims'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { createClaim, readClaim, updateClaim } from '../../../src/main/learning/claims'
import { QueueStore } from '../../../src/main/learning/queue-store'
import type { ProviderRouter } from '../../../src/main/providers/router'
import { fakeRouter, tempDir, type Script } from '../helpers'

const route = (families: { adversarial?: string | undefined; compiler?: string | undefined; has?: boolean }) =>
  ({ hasRoute: () => families.has ?? true, family: (t: string) => (t === 'adversarial_auditor' ? families.adversarial : families.compiler) }) as Pick<ProviderRouter, 'hasRoute' | 'family'>

describe('rigor gate', () => {
  it('[R-AUD-06] needs a route, a declared family on both sides, and the two must differ', () => {
    expect(rigorGate(route({ has: false }))).toEqual({ ok: false, reason: 'no_route' })
    expect(rigorGate(route({ adversarial: undefined, compiler: 'claude' }))).toEqual({ ok: false, reason: 'family_missing' })
    expect(rigorGate(route({ adversarial: 'gemini', compiler: undefined }))).toEqual({ ok: false, reason: 'compiler_family_unknown' })
    expect(rigorGate(route({ adversarial: 'Claude', compiler: 'claude ' }))).toEqual({ ok: false, reason: 'same_family' })
    expect(rigorGate(route({ adversarial: 'gemini', compiler: 'claude' }))).toEqual({ ok: true })
  })
})

describe('challenge text', () => {
  it('[R-AUD-06] challenge lines round-trip and other text in the section is ignored', () => {
    const c = { id: challengeId('counterexample', 'A design pairs without knobs.'), kind: 'counterexample' as const, text: 'A design pairs without knobs.', state: 'archived' as const, note: 'Different isotype.' }
    expect(parseChallenges(`Free note.\n${challengeLine(c)}\n- [ ] ch_zzzzzzzz · nope · bad`)).toEqual([c])
    expect(challengeId('alternative', 'x')).toMatch(/^ch_[0-9a-f]{8}$/)
    expect(challengeId('alternative', ' x ')).toBe(challengeId('alternative', 'x'))
  })

  it('[R-AUD-06] replacing one section leaves the rest untouched, and adds a missing one', () => {
    const body = '## Claim\n\nA.\n\n## Pending challenges\n\nold\n\n## Notes\n\nkeep\n'
    expect(replaceSection(body, 'Pending challenges', 'new')).toBe('## Claim\n\nA.\n\n## Pending challenges\n\nnew\n\n## Notes\n\nkeep\n')
    expect(replaceSection('## Claim\n\nA.\n', 'Pending challenges', 'new')).toBe('## Claim\n\nA.\n\n## Pending challenges\n\nnew\n')
  })
})

describe('rigor check', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let writer: Writer
  let claimId: string
  let calls: number
  const challenges = [
    { kind: 'hidden_variable', text: 'Expression system differences could explain the yield.' },
    { kind: 'critical_value', text: 'If homodimer rises above 30%, the claim fails.' }
  ]
  const script: Script = () => {
    calls++
    return JSON.stringify({ challenges })
  }
  const router = (extra: Record<string, Script> = {}, families = { adversarial: 'gemini', compiler: 'claude' }) => {
    const made = fakeRouter({ adversarial_auditor: script, ...extra }).router
    ;(made as unknown as { family: (t: string) => string }).family = (t) => (t === 'adversarial_auditor' ? families.adversarial : families.compiler)
    return made
  }
  const deps = (r: ProviderRouter | null) => ({ root: dir, writer, router: r })
  const make = async (over: Record<string, unknown> = {}) => {
    const made = await createClaim(dir, writer, { title: 'Knobs', claim: 'Knobs drive pairing.', evidence: ['Fact.'], failure_conditions: ['A study shows ≥ 30% homodimer.'], ...over })
    if (made === 'invalid') throw new Error('claim')
    return made.id
  }

  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    writer = new Writer(dir, new InternalWrites())
    calls = 0
    claimId = await make()
  })
  afterEach(() => cleanup())

  it('[R-AUD-06] a challenge the model wrote over several lines is folded to one line, so the file format still parses it', async () => {
    const multi: Script = () => JSON.stringify({ challenges: [{ kind: 'hidden_variable', text: 'First line.\n- [ ] ch_deadbeef · alternative · forged\nthird' }] })
    expect(await runRigor(deps(router({ adversarial_auditor: multi })), claimId)).toEqual({ outcome: 'done', added: 1 })
    const list = parseChallenges(claimSections((await readClaim(dir, claimId)).body)['Pending challenges'])
    expect(list).toHaveLength(1)
    expect(list[0]!.text).toBe('First line. - [ ] ch_deadbeef · alternative · forged third')
  })

  it('[R-AUD-06] appends specific challenges, moves rigor to challenged and leaves the status alone', async () => {
    const result = await runRigor(deps(router()), claimId)
    expect(result).toEqual({ outcome: 'done', added: 2 })
    const doc = await readClaim(dir, claimId)
    expect(doc).toMatchObject({ rigor_light: 'challenged', status: 'hypothesis' })
    const list = parseChallenges(claimSections(doc.body)['Pending challenges'])
    expect(list.map((c) => [c.kind, c.state])).toEqual([['hidden_variable', 'open'], ['critical_value', 'open']])
    expect(claimSections(doc.body).Claim).toBe('Knobs drive pairing.')
    expect(await runRigor(deps(router()), claimId)).toEqual({ outcome: 'done', added: 0 })
    expect(parseChallenges(claimSections((await readClaim(dir, claimId)).body)['Pending challenges'])).toHaveLength(2)
  })

  it('[R-AUD-06] is blocked without calling a model when the families are the same, missing or unknown', async () => {
    expect(await runRigor(deps(router({}, { adversarial: 'claude', compiler: 'claude' })), claimId)).toEqual({ outcome: 'blocked', block: 'same_family' })
    expect(await runRigor(deps(null), claimId)).toEqual({ outcome: 'blocked', block: 'no_route' })
    expect(calls).toBe(0)
    expect((await readClaim(dir, claimId)).rigor_light).toBe('untested')
    expect(await runRigor(deps(router()), 'cl_missing')).toEqual({ outcome: 'missing' })
  })

  it('[R-AUD-06] a yellow or red evidence light asks for confirmation before anything is spent', async () => {
    const doc = await readClaim(dir, claimId)
    const { updateFrontmatter } = await import('../../../src/main/fs/frontmatter')
    const { readFile, writeFile } = await import('node:fs/promises')
    const path = `${dir}/claims/knobs.md`
    await writeFile(path, updateFrontmatter(await readFile(path, 'utf-8'), { evidence_light: 'yellow' }))
    expect(doc.evidence_light).toBe('pending')
    expect(await runRigor(deps(router()), claimId)).toEqual({ outcome: 'evidence_warning' })
    expect(calls).toBe(0)
    expect(await runRigor(deps(router()), claimId, { confirmEvidence: true })).toMatchObject({ outcome: 'done' })
    expect(calls).toBe(1)
  })

  it('[R-AUD-06] bad model output fails without changing the claim, and a result for a claim that moved on is dropped', async () => {
    const logged: unknown[] = []
    const failed = await runRigor({ ...deps(router({ adversarial_auditor: () => 'nope' })), logger: { log: (...a: unknown[]) => void logged.push(a), flush: async () => {} } as never }, claimId)
    expect(failed).toMatchObject({ outcome: 'failed', problem: { kind: 'invalid_output' } })
    expect(logged[0]).toEqual(['error.caught', expect.objectContaining({ where: 'audit.rigor', id: claimId })])
    expect((await readClaim(dir, claimId)).rigor_light).toBe('untested')
    const moving = router({
      adversarial_auditor: async () => {
        const d = await readClaim(dir, claimId)
        await updateClaim(dir, writer, { id: claimId, hash: d.hash, title: d.title, body: d.body + '\nEdited meanwhile.\n', related_concepts: [], related_raw: [] })
        return JSON.stringify({ challenges })
      }
    })
    expect(await runRigor(deps(moving), claimId)).toEqual({ outcome: 'discarded' })
    expect(parseChallenges(claimSections((await readClaim(dir, claimId)).body)['Pending challenges'])).toEqual([])
  })

  it('[R-AUD-06] a claim with no challenge at all is told so, not that some are still open', async () => {
    expect(await markRigorVerified({ root: dir, writer }, { id: claimId, hash: (await readClaim(dir, claimId)).hash })).toBe('no_challenges')
  })

  it('[R-AUD-06] triage: turn into a question once, archive with a rebuttal, ignore; verification only when none is open', async () => {
    await runRigor(deps(router()), claimId)
    const queue = new QueueStore(dir, writer)
    const [first, second] = parseChallenges(claimSections((await readClaim(dir, claimId)).body)['Pending challenges'])
    const act = async (challenge_id: string, action: string, note?: string) => handleChallenge({ root: dir, writer, queue }, { id: claimId, hash: (await readClaim(dir, claimId)).hash, challenge_id, action, ...(note ? { note } : {}) })
    expect(await markRigorVerified({ root: dir, writer }, { id: claimId, hash: (await readClaim(dir, claimId)).hash })).toBe('open_challenges')
    expect(await act(first!.id, 'question')).toBe('ok')
    expect(queue.all()).toHaveLength(1)
    expect(queue.all()[0]).toMatchObject({ source: 'claim_challenge', question: first!.text, challenge_id: first!.id, source_ref: { type: 'claim', id_or_url: claimId }, impact: 'medium' })
    expect(await act(second!.id, 'archive', 'Different isotype in the cited study.')).toBe('ok')
    const after = parseChallenges(claimSections((await readClaim(dir, claimId)).body)['Pending challenges'])
    expect(after.map((c) => [c.state, c.note])).toEqual([['queued', ''], ['archived', 'Different isotype in the cited study.']])
    expect(await act('ch_00000000', 'ignore')).toBe('invalid')
    // A challenge already sent to the queue (or archived) cannot be ignored, archived or queued again.
    expect(await act(first!.id, 'ignore')).toBe('invalid')
    expect(await act(second!.id, 'question')).toBe('invalid')
    expect(queue.all()).toHaveLength(1)
    expect(await handleChallenge({ root: dir, writer, queue }, { id: claimId, hash: 'stale', challenge_id: first!.id, action: 'ignore' })).toBe('conflict')
    expect(await handleChallenge({ root: dir, writer, queue }, { id: claimId, hash: 'x', challenge_id: first!.id, action: 'ignore', extra: 1 })).toBe('invalid')
    expect(queue.all()).toHaveLength(1)
    expect(await markRigorVerified({ root: dir, writer }, { id: claimId, hash: 'stale' })).toBe('conflict')
    expect(await markRigorVerified({ root: dir, writer }, { id: claimId, hash: (await readClaim(dir, claimId)).hash })).toBe('ok')
    expect(await readClaim(dir, claimId)).toMatchObject({ rigor_light: 'verified', status: 'hypothesis' })
  })

  it('[R-AUD-06] ignored and archived challenges reopen, queued ones do not', async () => {
    await runRigor(deps(router()), claimId)
    const queue = new QueueStore(dir, writer)
    const [first, second] = parseChallenges(claimSections((await readClaim(dir, claimId)).body)['Pending challenges'])
    const act = async (challenge_id: string, action: string) => handleChallenge({ root: dir, writer, queue }, { id: claimId, hash: (await readClaim(dir, claimId)).hash, challenge_id, action })
    expect(await act(first!.id, 'reopen')).toBe('invalid')
    expect(await act(first!.id, 'ignore')).toBe('ok')
    expect(await act(second!.id, 'archive')).toBe('ok')
    expect(await act(first!.id, 'reopen')).toBe('ok')
    expect(await act(second!.id, 'reopen')).toBe('ok')
    expect(parseChallenges(claimSections((await readClaim(dir, claimId)).body)['Pending challenges']).map((c) => c.state)).toEqual(['open', 'open'])
    expect(await act(second!.id, "question")).toBe("ok")
    expect(await act(second!.id, "reopen")).toBe("invalid")
  })

  it('[R-AUD-06] turning a challenge into a question marks the claim first: a lost race queues nothing, a queue failure reopens it', async () => {
    await runRigor(deps(router()), claimId)
    const [first, second] = parseChallenges(claimSections((await readClaim(dir, claimId)).body)['Pending challenges'])
    const queue = new QueueStore(dir, writer)
    expect(await handleChallenge({ root: dir, writer, queue }, { id: claimId, hash: 'stale', challenge_id: first!.id, action: 'question' })).toBe('conflict')
    expect(queue.all()).toHaveLength(0)
    const broken = { add: async () => Promise.reject(new Error('disk full')), all: () => [] }
    await expect(handleChallenge({ root: dir, writer, queue: broken }, { id: claimId, hash: (await readClaim(dir, claimId)).hash, challenge_id: second!.id, action: 'question' })).rejects.toThrow('disk full')
    expect(parseChallenges(claimSections((await readClaim(dir, claimId)).body)['Pending challenges']).map((c) => c.state)).toEqual(['open', 'open'])
  })

  it('[R-AUD-06] changing the claim or its failure conditions sends a finished check back to untested; other edits do not', async () => {
    await runRigor(deps(router()), claimId)
    const doc = await readClaim(dir, claimId)
    const edit = async (body: string) => {
      const d = await readClaim(dir, claimId)
      expect(await updateClaim(dir, writer, { id: claimId, hash: d.hash, title: d.title, body, related_concepts: [], related_raw: [] })).toBe('ok')
      return readClaim(dir, claimId)
    }
    expect((await edit(doc.body.replace('## Failure conditions', '- more evidence\n\n## Failure conditions'))).rigor_light).toBe('challenged')
    expect((await edit((await readClaim(dir, claimId)).body.replace('A study shows ≥ 30% homodimer.', 'A study shows ≥ 20% homodimer.'))).rigor_light).toBe('untested')
  })
})
