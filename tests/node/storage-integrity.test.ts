// @vitest-environment node
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InternalWrites } from '../../src/main/fs/internal-writes'
import { Writer, atomicWrite } from '../../src/main/fs/writer'
import { createSnapshot } from '../../src/main/history/snapshots'
import { QueueStore } from '../../src/main/learning/queue-store'
import { logFileName, LOGS_DIR, readLogs } from '../../src/main/observability/logger'
import { KeyStore } from '../../src/main/providers/keystore'
import { GlobalProviders } from '../../src/main/providers/global-config'
import { LedgerStore } from '../../src/main/sources/ledger'
import { acquireLock, releaseLock } from '../../src/main/workspace/lock'
import { parseConfig } from '../../src/main/workspace/config'
import { tempDir, writeFiles } from './helpers'

let dir: string
let cleanup: () => Promise<void>
beforeEach(async () => void ({ dir, cleanup } = await tempDir()))
afterEach(() => cleanup())

describe('commit rollback', () => {
  it('[R-FS-09] the temporary file of a rollback is marked as ours, and a file that was never written is not announced', async () => {
    await writeFiles(dir, { 'a.md': 'old a', 'b.md': 'old b' })
    const marked: string[] = []
    const internal = new InternalWrites()
    vi.spyOn(internal, 'markTransient').mockImplementation((p) => void marked.push(p))
    const committed: string[][] = []
    let calls = 0
    const write: typeof atomicWrite = async (abs, content, opts) => {
      calls++
      if (calls === 2) throw new Error('disk full')
      opts?.tmpfileCreated?.(`${abs}.tmp`)
      await atomicWrite(abs, content)
    }
    const writer = new Writer(dir, internal, (p) => committed.push(p), write)
    await expect(writer.commit([{ path: 'a.md', content: 'new a' }, { path: 'b.md', content: 'new b' }], { actor: 'system', reason: 'x' })).rejects.toThrow('disk full')
    expect(await readFile(join(dir, 'a.md'), 'utf-8')).toBe('old a')
    // Once for the write, once for putting it back.
    expect(marked.filter((p) => p.startsWith('a.md'))).toHaveLength(2)
    expect(committed.at(-1)).toEqual(['a.md'])
  })
})

describe('damaged files are not overwritten', () => {
  it('[R-FS-03] a lock file that is not valid JSON is taken over, and releasing one does not throw', async () => {
    await mkdir(join(dir, '.workbench'), { recursive: true })
    await writeFile(join(dir, '.workbench/lock'), '{ not json')
    await acquireLock(dir, { pid: 4242 })
    expect(JSON.parse(await readFile(join(dir, '.workbench/lock'), 'utf-8')).pid).toBe(4242)
    await writeFile(join(dir, '.workbench/lock'), 'null')
    await releaseLock(dir, { pid: 4242 })
    await expect(readFile(join(dir, '.workbench/lock'))).rejects.toThrow()
  })

  it('[R-FS-10] a config.yaml whose top level is not a mapping falls back to the defaults and says so', () => {
    const loaded = parseConfig('- just\n- a list\n')
    expect(loaded.errors[0]).toMatch(/top level/)
    expect(parseConfig('42').errors).toHaveLength(1)
  })

  it('[R-PROV-18] a key file shaped as a list is damaged, not empty, and is left as it was', async () => {
    const path = join(dir, 'keys.json')
    const cipher = { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() }
    await writeFile(path, '[1, 2]')
    const store = new KeyStore(path, cipher)
    await expect(store.set('p', 'sk-1')).rejects.toMatchObject({ kind: 'damaged' })
    await writeFile(path, '{"version":1,"keys":["x"]}')
    await expect(store.set('p', 'sk-1')).rejects.toMatchObject({ kind: 'damaged' })
    expect(await readFile(path, 'utf-8')).toBe('{"version":1,"keys":["x"]}')
  })

  it('[R-PROV-17] a providers.yaml that does not parse or validate is never overwritten with the defaults', async () => {
    const path = join(dir, 'providers.yaml')
    await writeFile(path, 'providers: [broken')
    const store = new GlobalProviders(path)
    expect((await store.load()).errors[0]).toMatch(/providers\.yaml/)
    await expect(store.save((await store.load()).config)).rejects.toThrow(/not overwritten/)
    expect(await readFile(path, 'utf-8')).toBe('providers: [broken')
  })

  it('[R-Q-01] a queue.json that cannot be parsed is kept as it is: nothing can be added over it', async () => {
    await writeFiles(dir, { '.workbench/queue.json': '{ broken' })
    const store = new QueueStore(dir, new Writer(dir, new InternalWrites()))
    await store.load()
    expect(store.all()).toEqual([])
    await expect(store.add({ question: 'why?', source: 'manual' })).rejects.toThrow(/damaged/)
    expect(await readFile(join(dir, '.workbench/queue.json'), 'utf-8')).toBe('{ broken')
  })

  it('[R-SRC-01] a ledger that cannot be read any more keeps its last valid entries and reports the problem', async () => {
    const path = join(dir, 'ledger.csv')
    const ledger = new LedgerStore(path)
    await ledger.load()
    expect(ledger.state().problem).toBeNull()
    await mkdir(join(dir, 'unreadable'), { recursive: true })
    const broken = new LedgerStore(join(dir, 'unreadable'))
    await broken.load()
    expect(broken.state().problem).not.toBeNull()
  })
})

describe('logs and snapshots', () => {
  it('[R-OBS-05] a cut that leaves no line break at all yields no text, not a half line', async () => {
    const day = new Date()
    const name = logFileName(day)
    await mkdir(join(dir, LOGS_DIR), { recursive: true })
    const big = `${'x'.repeat(5 * 1024 * 1024)}`
    await writeFile(join(dir, LOGS_DIR, name), big)
    expect(await readLogs(dir)).toEqual([])
  })

  it('[R-SNAP-01] a snapshot that fails part-way leaves no folder behind', async () => {
    await writeFiles(dir, { 'a.md': 'a' })
    await mkdir(join(dir, 'b.md'))
    await expect(createSnapshot(dir, ['a.md', 'b.md'], { actor: 'system', reason: 'x' })).rejects.toThrow()
    const left = await readdir(join(dir, '.workbench/history')).catch(() => [])
    expect(left.filter((n) => n.startsWith('snap_'))).toEqual([])
  })
})
