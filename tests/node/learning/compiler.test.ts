// @vitest-environment node
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CompilerState } from '../../../src/shared/workspace'
import { InternalWrites } from '../../../src/main/fs/internal-writes'
import { Writer } from '../../../src/main/fs/writer'
import { listTimeline } from '../../../src/main/history/snapshots'
import { Compiler } from '../../../src/main/learning/compiler'
import type { Logger } from '../../../src/main/observability/logger'
import { conceptText, fakeRouter, tempDir, writeFiles, type Script } from '../helpers'

describe('compiler', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let states: CompilerState[]
  let events: { event: string; payload: Record<string, unknown> }[]
  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    states = []
    events = []
    await writeFiles(dir, { 'concepts/kih.md': conceptText({ id: 'c_02', title: 'KiH', extra: 'related_raw: [raw/a.pdf]\n' }, 'Old body by the learner.\n') })
  })
  afterEach(async () => {
    vi.useRealTimers()
    await cleanup()
  })

  const logger: Logger = { log: (event, payload = {}) => (events.push({ event, payload }), {} as never), flush: async () => {} }

  function compiler(script: Script, debounceMs = 20000) {
    const { router, calls } = fakeRouter({ wiki_compiler: script })
    const c = new Compiler({ root: dir, writer: new Writer(dir, new InternalWrites()), router: () => router, debounceMs, logger, now: () => new Date('2026-12-13T00:00:00Z'), onState: (s) => states.push(s) })
    return { c, calls }
  }

  const body = (text: string) => JSON.stringify({ body: text })

  it('[R-COMP-02] merges requests of one session; each request restarts the wait', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { c, calls } = compiler(() => body('Merged.'))
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm1', question: 'q1', answer: 'a1' }] })
    await vi.advanceTimersByTimeAsync(12000)
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm2', question: 'q2', answer: 'a2' }] })
    await vi.advanceTimersByTimeAsync(13000)
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm3', question: 'q3', answer: 'a3' }] })
    await vi.advanceTimersByTimeAsync(19999)
    expect(calls).toHaveLength(0)
    expect(c.state()).toMatchObject({ state: 'debouncing', pending: 1 })
    await vi.advanceTimersByTimeAsync(1)
    vi.useRealTimers()
    await c.whenIdle()
    expect(calls).toHaveLength(1)
    const input = String(calls[0]!.messages[0]!.content)
    expect(input.match(/Learner: q\d/g)).toEqual(['Learner: q1', 'Learner: q2', 'Learner: q3'])
    expect(events.find((e) => e.event === 'compiler.commit')!.payload).toMatchObject({ session_id: 's1', turns: ['m1', 'm2', 'm3'], files: ['concepts/kih.md'] })
  })

  it('[R-COMP-02] compile now releases waiting requests immediately', async () => {
    const { c, calls } = compiler(() => body('Now.'))
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm1', question: 'q', answer: 'a' }] })
    c.flush()
    await c.whenIdle()
    expect(calls).toHaveLength(1)
    expect(c.state()).toEqual({ state: 'idle' })
  })

  it('[R-COMP-03] reads the latest file, replaces only the body and keeps frontmatter fields', async () => {
    const { c, calls } = compiler(() => body('## Mechanism\nNew synthesis.'))
    await writeFile(join(dir, 'concepts/kih.md'), conceptText({ id: 'c_02', title: 'KiH', status: 'exploring', extra: 'related_raw: [raw/a.pdf]\ntags: [mine]\n' }, 'Edited in Obsidian.\n'))
    c.request({ sessionId: 's1', conceptId: 'c_02', conclusions: [{ questionId: 'q1', question: 'Why?', answer: 'Because.' }] })
    c.flush()
    await c.whenIdle()
    expect(String(calls[0]!.messages[0]!.content)).toContain('Edited in Obsidian.')
    expect(String(calls[0]!.messages[0]!.content)).toContain('Resolved — Q: Why?\nA: Because.')
    const after = await readFile(join(dir, 'concepts/kih.md'), 'utf-8')
    expect(after).toBe(
      '---\nid: c_02\ntitle: "KiH"\nparent_id: root\nstatus: exploring\nupdated_at: "2026-12-13T00:00:00.000Z"\nrelated_raw: [raw/a.pdf]\ntags: [mine]\n---\n## Mechanism\nNew synthesis.\n'
    )
  })

  it('[R-COMP-04] reruns once when the file changes during the model call, fails on a second conflict', async () => {
    let n = 0
    const { c, calls } = compiler(async () => {
      n++
      if (n <= 1) await writeFile(join(dir, 'concepts/kih.md'), conceptText({ id: 'c_02', title: 'KiH' }, `external ${n}\n`))
      return body(`result ${n}`)
    })
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm1', question: 'q', answer: 'a' }] })
    c.flush()
    await c.whenIdle()
    expect(calls).toHaveLength(2)
    expect(await readFile(join(dir, 'concepts/kih.md'), 'utf-8')).toContain('result 2')

    const { c: c2 } = compiler(async () => {
      await writeFile(join(dir, 'concepts/kih.md'), conceptText({ id: 'c_02', title: 'KiH' }, `always ${Math.random()}\n`))
      return body('never written')
    })
    c2.request({ sessionId: 's2', conceptId: 'c_02', turns: [{ id: 'm9', question: 'q', answer: 'a' }] })
    c2.flush()
    await c2.whenIdle()
    expect(await readFile(join(dir, 'concepts/kih.md'), 'utf-8')).not.toContain('never written')
    expect(c2.state()).toMatchObject({ state: 'error', pending: 1, problem: { kind: 'unreadable' } })
  })

  it('[R-COMP-05] commits through the writer with a snapshot and logs compiler.commit', async () => {
    const { c } = compiler(() => body('B'))
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm1', question: 'q', answer: 'a' }] })
    c.flush()
    await c.whenIdle()
    const [entry] = await listTimeline(dir)
    expect(entry).toMatchObject({ actor: 'system', reason: 'compile s1', affected_files: ['concepts/kih.md'] })
    expect(events.find((e) => e.event === 'compiler.commit')!.payload.snapshot_id).toBe(entry!.snapshot_id)
  })

  it('[R-COMP-06] a failed compile writes nothing and keeps the batch for the next attempt', async () => {
    let fail = true
    const { c, calls } = compiler(() => (fail ? 'not json' : body('Recovered.')))
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm1', question: 'q', answer: 'a' }] })
    c.flush()
    await c.whenIdle()
    expect(c.state()).toMatchObject({ state: 'error', pending: 1, problem: { kind: 'invalid_output' } })
    expect(await listTimeline(dir)).toEqual([])
    fail = false
    c.flush()
    await c.whenIdle()
    expect(c.state()).toEqual({ state: 'idle' })
    expect(String(calls.at(-1)!.messages[0]!.content)).toContain('Learner: q')
    expect(await readFile(join(dir, 'concepts/kih.md'), 'utf-8')).toContain('Recovered.')
  })

  it('[R-COMP-06] one concept compiling fine does not clear the failure of another', async () => {
    await writeFiles(dir, { 'concepts/other.md': conceptText({ id: 'c_03', title: 'Other' }, 'Other body.\n') })
    const { c } = compiler((req) => (String(req.messages[0]!.content).includes('boom') ? 'not json' : body('Fine.')))
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm1', question: 'boom', answer: 'a' }] })
    c.flush()
    await c.whenIdle()
    expect(c.state()).toMatchObject({ state: 'error', problem: { kind: 'invalid_output' } })
    c.request({ sessionId: 's2', conceptId: 'c_03', turns: [{ id: 'm2', question: 'fine', answer: 'a' }] })
    c.flush()
    await c.whenIdle()
    expect(await readFile(join(dir, 'concepts/other.md'), 'utf-8')).toContain('Fine.')
    expect(c.state()).toMatchObject({ state: 'error', pending: 1, problem: { kind: 'invalid_output' } })
  })

  it('[R-COMP-08] the state names the concepts that wait; a failed batch can be skipped, clearing the failure, while the others stay', async () => {
    const { c, calls } = compiler(() => 'not json')
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm1', question: 'q', answer: 'a' }] })
    expect(c.state()).toMatchObject({ state: 'debouncing', concepts: ['c_02'] })
    c.flush()
    await c.whenIdle()
    expect(c.state()).toMatchObject({ state: 'error', pending: 1, concepts: ['c_02'], problem: { kind: 'invalid_output' } })
    c.request({ sessionId: 's2', conceptId: 'c_02', turns: [{ id: 'm2', question: 'q2', answer: 'a2' }] })
    expect(c.skip()).toBe(1)
    expect(c.state()).toMatchObject({ state: 'debouncing', pending: 1 })
    const attempts = calls.length
    c.flush()
    await c.whenIdle()
    expect(calls.length).toBeGreaterThan(attempts)
    expect(String(calls.at(-1)!.messages[0]!.content)).not.toContain('Learner: q\n')
    expect(c.skip()).toBe(1)
    expect(c.state()).toEqual({ state: 'idle' })
  })

  it('[R-COMP-08] Skip drops the failed part of a batch that new requests have joined, and keeps what is new', async () => {
    const { c, calls } = compiler(() => 'not json')
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm1', question: 'old q', answer: 'a' }] })
    c.flush()
    await c.whenIdle()
    expect(c.state()).toMatchObject({ state: 'error', pending: 1 })
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm2', question: 'new q', answer: 'a2' }] })
    expect(c.skip()).toBe(1)
    const attempts = calls.length
    c.flush()
    await c.whenIdle()
    const sent = String(calls.slice(attempts).at(0)!.messages[0]!.content)
    expect(sent).toContain('new q')
    expect(sent).not.toContain('old q')
  })

  it('[R-COMP-09] a batch for a concept that was deleted is dropped quietly, and clears a failure it had caused', async () => {
    let fail = true
    const { c, calls } = compiler(() => (fail ? 'not json' : body('x')))
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm1', question: 'q', answer: 'a' }] })
    c.flush()
    await c.whenIdle()
    expect(c.state()).toMatchObject({ state: 'error' })
    await rm(join(dir, 'concepts/kih.md'))
    c.flush()
    await c.whenIdle()
    expect(c.state()).toEqual({ state: 'idle' })
    expect(events.some((e) => e.event === 'compiler.dropped' && e.payload.reason === 'concept_gone')).toBe(true)
    fail = false
    const before = calls.length
    c.flush()
    await c.whenIdle()
    expect(calls.length).toBe(before)
  })

  it('[R-COMP-09] disposing stops a model call that is still running and drops what waits, without reporting a failure', async () => {
    let started!: () => void
    const running = new Promise<void>((r) => (started = r))
    const { c } = compiler(
      (req) =>
        new Promise((_, reject) => {
          started()
          req.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
    )
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm1', question: 'q', answer: 'a' }] })
    c.request({ sessionId: 's2', conceptId: 'c_02', turns: [{ id: 'm2', question: 'q2', answer: 'a2' }] })
    c.flush()
    await running
    c.dispose()
    await c.whenIdle()
    expect(c.state()).toEqual({ state: 'idle' })
    expect(events.some((e) => e.event === 'compiler.dropped' && e.payload.reason === 'shutdown')).toBe(true)
  })

  it('[R-COMP-01] jobs run one at a time in order', async () => {
    let active = 0
    let peak = 0
    const { c } = compiler(async () => {
      peak = Math.max(peak, ++active)
      await new Promise((r) => setTimeout(r, 10))
      active--
      return body('x')
    })
    c.request({ sessionId: 's1', conceptId: 'c_02', turns: [{ id: 'm1', question: 'q', answer: 'a' }] })
    c.request({ sessionId: 's2', conceptId: 'c_02', turns: [{ id: 'm2', question: 'q', answer: 'a' }] })
    c.flush()
    await c.whenIdle()
    expect(peak).toBe(1)
    expect((await listTimeline(dir)).map((e) => e.reason)).toEqual(['compile s2', 'compile s1'])
  })

  it('[R-COMP-07] status jobs change only status, and skip when the precondition fails', async () => {
    const { c } = compiler(() => body('x'))
    c.setStatus('c_02', 'mastered', 'blind_spot')
    await c.whenIdle()
    expect(await listTimeline(dir)).toEqual([])
    c.setStatus('c_02', 'mastered', 'exploring')
    await c.whenIdle()
    const after = await readFile(join(dir, 'concepts/kih.md'), 'utf-8')
    expect(after).toContain('status: mastered\n')
    expect(after).toContain('Old body by the learner.')
    expect((await listTimeline(dir))[0]!.reason).toBe('status c_02 → mastered')
  })
})
