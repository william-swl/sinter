import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import chokidar from 'chokidar'
import writeFileAtomic from 'write-file-atomic'
import YAML, { LineCounter } from 'yaml'
import { LedgerFileSchema, type LedgerEntry, type LedgerProblem, type LedgerState } from '../../shared/sources'

export const LEDGER_FILE = 'sources.yaml'

/** R-SRC-01: `~/.workbench/sources.yaml`. */
export function defaultLedgerPath(): string {
  return join(homedir(), '.workbench', LEDGER_FILE)
}

export type ParsedLedger = { ok: true; entries: LedgerEntry[] } | { ok: false; problem: LedgerProblem }

/** R-SRC-01: parse and validate; a problem carries the 1-based line it was found on when known. */
export function parseLedger(text: string): ParsedLedger {
  const lineCounter = new LineCounter()
  const doc = YAML.parseDocument(text, { lineCounter })
  const first = doc.errors[0]
  if (first) return { ok: false, problem: { line: first.linePos?.[0]?.line ?? null, message: first.message.split('\n')[0]! } }
  const value = (doc.toJS() ?? {}) as unknown
  const parsed = LedgerFileSchema.safeParse(value)
  if (parsed.success) return { ok: true, entries: parsed.data.sources }
  const issue = parsed.error.issues[0]!
  // A missing key has no node of its own; report the nearest enclosing one.
  let line: number | null = null
  for (let n = issue.path.length; n >= 0 && line === null; n--) {
    const node = doc.getIn(issue.path.slice(0, n), true) as { range?: [number, number, number] } | undefined
    if (node?.range) line = lineCounter.linePos(node.range[0]).line
  }
  const where = issue.path.length ? issue.path.join('.') : 'ledger'
  return { ok: false, problem: { line, message: `${where}: ${issue.message}` } }
}

export function serializeLedger(entries: LedgerEntry[]): string {
  return YAML.stringify({ sources: entries.map((e) => ({ match: e.match, tier: e.tier, domains: e.domains })) })
}

/** True when `identity` (a URL, host or name) is covered by the entry's `match`. */
export function ledgerMatches(match: string, identity: string): boolean {
  const m = match.trim().toLowerCase()
  const id = identity.trim().toLowerCase()
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(m)) {
    let host: string
    try {
      host = new URL(id).hostname
    } catch {
      host = id.replace(/^[a-z]+:\/\//, '').split('/')[0]!
    }
    return host === m || host.endsWith(`.${m}`)
  }
  return id.includes(m)
}

/** The most specific (longest) matching entry wins; a tie goes to the earlier entry. */
export function matchLedger(entries: readonly LedgerEntry[], identity: string): LedgerEntry | null {
  let best: LedgerEntry | null = null
  for (const entry of entries) if (ledgerMatches(entry.match, identity) && (!best || entry.match.length > best.match.length)) best = entry
  return best
}

/**
 * R-SRC-01: the global ledger. A broken file never replaces the last valid one; the problem is reported instead
 * and clears itself when the file is fixed.
 */
export class LedgerStore {
  private entries: LedgerEntry[] = []
  private problem: LedgerProblem | null = null
  private watcher: ReturnType<typeof chokidar.watch> | null = null
  private readonly listeners = new Set<(state: LedgerState) => void>()
  private reading: Promise<void> = Promise.resolve()

  constructor(readonly path: string = defaultLedgerPath()) {}

  state(): LedgerState {
    return { entries: this.entries, problem: this.problem, path: this.path }
  }

  onChange(listener: (state: LedgerState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Reads the file once; a missing file is an empty ledger. */
  load(): Promise<void> {
    // A failed read does not stop the ones after it.
    const run = () => this.read()
    this.reading = this.reading.then(run, run)
    return this.reading
  }

  private async read(): Promise<void> {
    let text: string
    try {
      text = await readFile(this.path, 'utf-8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
        this.entries = []
        this.problem = null
      } else {
        // Unreadable right now: the last valid ledger stays, and the problem is shown.
        this.problem = { line: null, message: (e as Error).message.split('\n')[0]! }
      }
      return this.emit()
    }
    const parsed = parseLedger(text)
    if (parsed.ok) {
      this.entries = parsed.entries
      this.problem = null
    } else {
      this.problem = parsed.problem
    }
    this.emit()
  }

  private emit(): void {
    for (const l of this.listeners) {
      // One listener that throws must not keep the others (or the reader) from the new state.
      try {
        l(this.state())
      } catch {
        continue
      }
    }
  }

  /** Watches the hidden directory (not only the file) so a file created later is noticed. */
  async watch(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true })
    await this.load()
    this.watcher = chokidar.watch(dirname(this.path), { ignoreInitial: true, depth: 0, awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 20 } })
    const changed = (p: string) => {
      if (p === this.path) void this.load()
    }
    this.watcher.on('add', changed).on('change', changed).on('unlink', changed)
  }

  async close(): Promise<void> {
    await this.watcher?.close()
    this.watcher = null
  }

  /** Writes a new ledger. The caller edits `entries`; a broken file on disk is replaced by a valid one. */
  async save(entries: LedgerEntry[]): Promise<void> {
    const parsed = LedgerFileSchema.parse({ sources: entries })
    // Saves run one after another, so two writes finishing together cannot leave the older one on disk.
    const run = async () => {
      await mkdir(dirname(this.path), { recursive: true })
      await writeFileAtomic(this.path, serializeLedger(parsed.sources), { mode: 0o600 })
    }
    const done = this.saving.then(run, run)
    this.saving = done.then(() => undefined, () => undefined)
    await done
    await this.load()
  }
  private saving: Promise<void> = Promise.resolve()
}
