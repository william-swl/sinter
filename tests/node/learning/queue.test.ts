// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { QUESTION_STATUSES, type QueueItem } from '../../../src/shared/schema'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { listTimeline } from '../../../src/main/history/snapshots'
import { normalizeQuestion, parseSlashQ, transition, type QueueEvent } from '../../../src/main/learning/queue-machine'
import { QUEUE_FILE, QueueStore, TransitionError } from '../../../src/main/learning/queue-store'
import { tempDir, writeFiles } from '../helpers'

describe('queue state machine', () => {
  it('[R-Q-03] allows exactly the documented transitions', () => {
    const allowed: Record<string, string> = {
      'open:start': 'exploring',
      'open:suspect': 'suspected_resolved',
      'exploring:suspect': 'suspected_resolved',
      'suspected_resolved:confirm': 'resolved',
      'suspected_resolved:reject': 'exploring'
    }
    for (const status of QUESTION_STATUSES) {
      for (const event of ['start', 'suspect', 'confirm', 'reject'] as QueueEvent[]) {
        expect(transition(status, event), `${status}:${event}`).toBe(allowed[`${status}:${event}`] ?? null)
      }
    }
  })

  it('[R-Q-01] parses /q commands', () => {
    expect(parseSlashQ('/q Why does KiH need CrossMab?')).toBe('Why does KiH need CrossMab?')
    expect(parseSlashQ('  /Q   trimmed  ')).toBe('trimmed')
    expect(parseSlashQ('/q')).toBe('')
    expect(parseSlashQ('/quote this')).toBeNull()
    expect(parseSlashQ('ask normally')).toBeNull()
  })

  it('[R-Q-02] normalizes whitespace and case', () => {
    expect(normalizeQuestion('  Why   KiH?\n')).toBe(normalizeQuestion('why kih?'))
  })
})

describe('queue store', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let store: QueueStore
  let changes: QueueItem[][]
  let t: number
  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    changes = []
    t = Date.parse('2026-12-12T08:00:00Z')
    store = new QueueStore(dir, new Writer(dir, new InternalWrites()), (items) => changes.push([...items]), undefined, () => new Date((t += 1000)))
    await store.load()
  })
  afterEach(() => cleanup())

  it('[R-Q-01] a change that could not be written is taken back: memory and disk keep agreeing', async () => {
    const { item } = await store.add({ question: 'first question', source: 'manual' })
    let fail = true
    const flaky = new Writer(dir, new InternalWrites(), () => {}, async (abs, content) => {
      if (fail) throw new Error('disk full')
      const { atomicWrite } = await import('../../../src/main/fs/writer')
      await atomicWrite(abs, content)
    })
    const other = new QueueStore(dir, flaky)
    await other.load()
    await expect(other.update(item.id, { pinned: true })).rejects.toThrow('disk full')
    await expect(other.add({ question: 'second question', source: 'manual' })).rejects.toThrow('disk full')
    expect(other.all().map((i) => [i.question, i.pinned])).toEqual([['first question', false]])
    fail = false
    await other.update(item.id, { pinned: true })
    expect(other.get(item.id)?.pinned).toBe(true)
  })

  it('[R-Q-08] the same long selection collected twice is one question', async () => {
    const long = 'z'.repeat(600)
    const a = await store.add({ question: long, source: 'selection', source_ref: { type: 'session', id_or_url: 's', excerpt: 'e' } })
    const b = await store.add({ question: long, source: 'selection', source_ref: { type: 'session', id_or_url: 's', excerpt: 'e' } })
    expect(b.created).toBe(false)
    expect(b.item.id).toBe(a.item.id)
  })

  it('[R-Q-01] records the source, session context and truncates selections to 500 characters', async () => {
    const { item } = await store.add({
      question: 'x'.repeat(600),
      source: 'selection',
      source_ref: { type: 'session', id_or_url: 'sess_1', excerpt: 'y'.repeat(600) },
      parent_session_id: 'sess_1',
      parent_concept_id: 'c_02'
    })
    expect(item).toMatchObject({ source: 'selection', status: 'open', parent_session_id: 'sess_1', parent_concept_id: 'c_02', pinned: false, archived: false, created_at: '2026-12-12T08:00:01.000Z' })
    expect(item.question).toHaveLength(500)
    expect(item.source_ref!.excerpt).toHaveLength(500)
    expect(item.id).toMatch(/^q_[0-9a-z]{26}$/)
    const onDisk = JSON.parse(await readFile(join(dir, QUEUE_FILE), 'utf-8'))
    expect(onDisk).toEqual([item])
    expect(await listTimeline(dir)).toEqual([])
  })

  it('[R-Q-02] does not add an unresolved duplicate, but allows re-asking a resolved one', async () => {
    const a = await store.add({ question: 'Why KiH?', source: 'slash' })
    const b = await store.add({ question: '  why   kih? ', source: 'bubble' })
    expect(b).toEqual({ item: a.item, created: false })
    await store.apply(a.item.id, 'suspect')
    await store.apply(a.item.id, 'confirm')
    expect((await store.add({ question: 'Why KiH?', source: 'slash' })).created).toBe(true)
    expect(store.all()).toHaveLength(2)
  })

  it('[R-Q-03] rejects invalid transitions; reject clears evidence, confirm keeps it', async () => {
    const { item } = await store.add({ question: 'Q', source: 'slash' })
    await expect(store.apply(item.id, 'confirm')).rejects.toBeInstanceOf(TransitionError)
    expect(store.get(item.id)!.status).toBe('open')
    const evidence = { session_id: 's', draft_answer: 'A', confidence: 0.9, detected_at: 'now' }
    await store.apply(item.id, 'suspect', { suspected_evidence: evidence })
    await store.apply(item.id, 'reject')
    expect(store.get(item.id)).toMatchObject({ status: 'exploring', suspected_evidence: null })
    await store.apply(item.id, 'suspect', { suspected_evidence: evidence })
    await store.apply(item.id, 'confirm')
    expect(store.get(item.id)).toMatchObject({ status: 'resolved', suspected_evidence: evidence })
  })

  it('[R-Q-04] pin and archive are independent of status', async () => {
    const { item } = await store.add({ question: 'Q', source: 'slash' })
    await store.update(item.id, { pinned: true, archived: true })
    expect(store.get(item.id)).toMatchObject({ pinned: true, archived: true, status: 'open' })
    await store.apply(item.id, 'start')
    expect(store.get(item.id)).toMatchObject({ pinned: true, archived: true, status: 'exploring' })
  })

  it('loads queue.json, dropping invalid entries', async () => {
    const valid = { id: 'q_1', question: 'Q', source: 'kickoff', status: 'open', created_at: '2026-12-12T00:00:00Z' }
    await writeFiles(dir, { [QUEUE_FILE]: JSON.stringify([valid, { id: 'q_2', status: 'weird' }]) })
    await store.load()
    expect(store.all()).toEqual([expect.objectContaining({ id: 'q_1', parent_concept_id: null, archived: false })])
  })
})

describe('claim challenges in the queue', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let store: QueueStore
  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    store = new QueueStore(dir, new Writer(dir, new InternalWrites()))
  })
  afterEach(() => cleanup())
  const challenge = (over: Record<string, unknown> = {}) => ({
    question: 'Does a shape-blind design pair as well?',
    source: 'claim_challenge' as const,
    source_ref: { type: 'claim' as const, id_or_url: 'cl_1', excerpt: '' },
    challenge_id: 'ch_1',
    impact: 'high' as const,
    conflict_flag: true,
    ...over
  })

  it('[R-Q-08] queues a challenge with its claim link, impact and conflict flag, and never twice', async () => {
    const first = await store.add(challenge())
    expect(first.created).toBe(true)
    expect(first.item).toMatchObject({ source: 'claim_challenge', source_ref: { type: 'claim', id_or_url: 'cl_1' }, challenge_id: 'ch_1', impact: 'high', conflict_flag: true, status: 'open', parent_concept_id: null })
    expect((await store.add(challenge())).created).toBe(false)
    expect((await store.add(challenge({ question: 'Reworded entirely?' }))).item.id).toBe(first.item.id)
    await store.apply(first.item.id, 'suspect')
    await store.apply(first.item.id, 'confirm')
    expect((await store.add(challenge())).item.id).toBe(first.item.id)
    expect((await store.add(challenge({ challenge_id: 'ch_2', question: 'Another?' }))).created).toBe(true)
    expect((await store.add(challenge({ source_ref: { type: 'claim', id_or_url: 'cl_2', excerpt: '' } }))).created).toBe(true)
    expect(store.all()).toHaveLength(3)
  })

  it('[R-Q-08] old queue files without the new fields still load, and a challenge never blocks a concept from mastery', async () => {
    await writeFiles(dir, { '.workbench/queue.json': JSON.stringify([{ id: 'q_old', question: 'Old?', source: 'slash', status: 'open', created_at: 't' }]) })
    const loaded = new QueueStore(dir, new Writer(dir, new InternalWrites()))
    await loaded.load()
    expect(loaded.all()[0]).toMatchObject({ challenge_id: null, impact: null, conflict_flag: false })
    const { shouldMaster } = await import('../../../src/main/learning/mastery')
    const concept = await store.add({ question: 'Why?', source: 'slash', parent_concept_id: 'c_1' })
    await store.apply(concept.item.id, 'suspect', { suspected_evidence: { session_id: 's', draft_answer: 'Because.', confidence: 1, detected_at: 't' } })
    await store.apply(concept.item.id, 'confirm')
    await store.add(challenge())
    expect(shouldMaster('exploring', store.all(), 'c_1')).toBe(true)
  })
})
