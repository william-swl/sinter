// @vitest-environment node
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { InternalWrites } from '../../src/main/fs/internal-writes'
import { Writer, atomicWrite } from '../../src/main/fs/writer'
import { listTimeline } from '../../src/main/history/snapshots'
import { sanitize } from '../../src/main/observability/sanitizer'
import { parseCliLine, type ParseState } from '../../src/main/providers/cli'
import { acquireLock, WorkspaceLockedElsewhereError } from '../../src/main/workspace/lock'
import { tempDir } from './helpers'

let dir: string
let cleanup: () => Promise<void>
beforeEach(async () => void ({ dir, cleanup } = await tempDir()))
afterEach(() => cleanup())

describe('0.1.21 write bookkeeping and locks', () => {
  it('[R-FS-09] deleting a file that is already gone leaves no registered marker behind', async () => {
    const internal = new InternalWrites()
    const writer = new Writer(dir, internal, () => {}, atomicWrite)
    await writer.commit([{ path: 'gone.md', content: null }], { actor: 'system', reason: 'x' })
    expect(internal.has('gone.md')).toBe(false)
  })

  it('[R-FS-03] a lock written on another computer is not taken over silently', async () => {
    await mkdir(join(dir, '.workbench'), { recursive: true })
    await writeFile(join(dir, '.workbench/lock'), JSON.stringify({ pid: 5, hostname: 'office', started_at: '2026-12-01T00:00:00.000Z' }))
    await expect(acquireLock(dir, { pid: 10, hostname: 'home' })).rejects.toBeInstanceOf(WorkspaceLockedElsewhereError)
    expect(JSON.parse(await readFile(join(dir, '.workbench/lock'), 'utf-8')).hostname).toBe('office')
  })

  it('[R-OBS-04] Google API keys and private keys are hidden under their own names', () => {
    expect(sanitize({ 'x-goog-api-key': 'abc', private_key: 'pem', note: 'ok' })).toEqual({ 'x-goog-api-key': '[REDACTED]', private_key: '[REDACTED]', note: 'ok' })
  })

  it('[R-SNAP-05] a limited timeline read returns the newest entries only', async () => {
    await mkdir(join(dir, '.workbench/history'), { recursive: true })
    const line = (n: number) =>
      JSON.stringify({ snapshot_id: `snap_${String(n).padStart(26, '0')}`, ts: `2026-12-0${n}T00:00:00.000Z`, actor: 'user', reason: 'edit', affected_files: [], absent: [] })
    await writeFile(join(dir, '.workbench/history/timeline.jsonl'), [1, 2, 3].map(line).join('\n') + '\n')
    const all = await listTimeline(dir)
    expect(all.map((e) => e.ts.slice(8, 10))).toEqual(['03', '02', '01'])
    expect((await listTimeline(dir, 2)).map((e) => e.ts.slice(8, 10))).toEqual(['03', '02'])
    await appendFile(join(dir, '.workbench/history/timeline.jsonl'), 'broken\n')
    expect(await listTimeline(dir, 1)).toHaveLength(1)
  })
})

describe('0.1.21 Codex stream', () => {
  const fresh = (): ParseState => ({ text: '', sawDelta: false, error: null, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, handshake: false, terminal: false, agentItemId: null, agentItemText: '' })
  const line = (type: string, text: string) => JSON.stringify({ type, item: { id: 'i1', type: 'agent_message', text } })

  it('[R-PROV-09] a revision that is not an extension replaces the item text instead of repeating it', () => {
    const state = fresh()
    expect(parseCliLine('codex', line('item.updated', 'Hello wor'), state)).toBe('Hello wor')
    expect(parseCliLine('codex', line('item.completed', 'Hello there'), state)).toBe('there')
    expect(state.text).toBe('Hello there')
    expect(state.agentItemId).toBeNull()
  })

  it('[R-PROV-09] an empty completed item still ends the item', () => {
    const state = fresh()
    parseCliLine('codex', line('item.updated', 'Hi'), state)
    expect(parseCliLine('codex', line('item.completed', ''), state)).toBeNull()
    expect(state.agentItemId).toBeNull()
  })
})
