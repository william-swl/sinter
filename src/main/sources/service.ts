import { listMetas, readCacheText } from '../ingest/cache'
import { uniqueRawName } from '../ingest/pipeline'
import { cacheIdFor } from '../ingest/cache'
import { sha256 } from '../fs/internal-writes'
import { VersionConflict, type Writer } from '../fs/writer'
import {
  JudgementPatchSchema,
  MAX_LINKS_PER_FETCH,
  type LedgerEntry,
  type LedgerState,
  type LinkCandidate,
  type LinkResult,
  type SourceInfo
} from '../../shared/sources'
import { LinkFetcher, type FetchDeps } from './fetcher'
import { patchJudgement, readJudgementsChecked, resolveSource } from './judgements'
import type { LedgerStore } from './ledger'
import { extractLinks, normalizeUrl } from './links'

/** R-SRC-05: write a fetched page into raw/ under a unique name. It only stores the bytes; ingesting is the person's choice. */
export async function saveFetchedRaw(root: string, writer: Writer, name: string, bytes: Buffer): Promise<string> {
  // Two fetches can pick the same free name at once; the loser asks for a fresh one.
  for (let attempt = 1; ; attempt++) {
    const path = await uniqueRawName(root, name)
    try {
      await writer.commit([{ path, content: bytes, expected: null }], { actor: 'user', reason: 'link fetch' })
      return path
    } catch (e) {
      if (!(e instanceof VersionConflict) || attempt >= 5) throw e
    }
  }
}

export interface SourcesDeps {
  root: string
  writer: Writer
  ledger: LedgerStore
  /** Store fetched bytes under raw/ and return the raw/ path. Fetched files are not ingested automatically (R-SRC-05). */
  saveRaw: (name: string, bytes: Buffer) => Promise<string>
  emitLinks: (payload: { file: string; results: LinkResult[] }) => void
  /** Tests inject a fake network. */
  network?: Pick<FetchDeps, 'fetch' | 'resolveHost'>
  now?: () => Date
}

/**
 * R-SRC-02 / R-SRC-04 / R-SRC-05: source judgement and the link list of one open project.
 * One instance per workspace; `dispose` stops any fetch so nothing is written into the next project.
 */
export class SourcesService {
  /** One fetcher per report: its progress, results and `via_report` can never be mixed up with another report's. */
  private readonly fetchers = new Map<string, LinkFetcher>()
  /** Cross-site redirect targets are allowed to be fetched later, per report file. */
  private readonly candidates = new Map<string, Set<string>>()
  private disposed = false

  constructor(private readonly deps: SourcesDeps) {}

  ledgerState(): LedgerState {
    return this.deps.ledger.state()
  }

  saveLedger(entries: LedgerEntry[]): Promise<void> {
    return this.deps.ledger.save(entries)
  }

  private async metaFor(file: string) {
    const meta = (await listMetas(this.deps.root)).find((m) => m.source === file || m.aliases.includes(file))
    if (!meta) throw new Error('This file has not been indexed yet')
    return meta
  }

  async info(file: string): Promise<SourceInfo> {
    const meta = await this.metaFor(file)
    const judgements = await readJudgementsChecked(this.deps.root)
    const judgement = judgements.file.items[meta.id] ?? null
    const ledger = this.deps.ledger.state()
    return {
      file,
      resolved: resolveSource({ judgement, ledger: ledger.entries, identities: [meta.title, meta.source] }),
      ledgerProblem: ledger.problem,
      judgementsProblem: judgements.problem
    }
  }

  async setJudgement(file: string, patch: unknown): Promise<SourceInfo> {
    const parsed = JudgementPatchSchema.parse(patch)
    const meta = await this.metaFor(file)
    await patchJudgement(this.deps.writer, this.deps.root, meta.id, parsed, this.deps.now)
    return this.info(file)
  }

  /** R-SRC-04: local extraction from the cached text; no request is made. */
  async links(file: string): Promise<LinkCandidate[]> {
    const meta = await this.metaFor(file)
    const found = extractLinks(await readCacheText(this.deps.root, meta.id))
    const known = new Set(found.map((l) => l.url))
    const extra = [...(this.candidates.get(file) ?? [])].filter((u) => !known.has(u))
    return [...found, ...extra.map((url) => ({ url, kind: 'web' as const, places: [] }))]
  }

  private fetcherFor(file: string): LinkFetcher {
    const existing = this.fetchers.get(file)
    if (existing) return existing
    const fetcher = new LinkFetcher({
      ...this.deps.network,
      save: async (name, bytes, url) => {
        const saved = await this.deps.saveRaw(name, bytes)
        // Remember where it came from so the ledger can judge it and a report's reach is never counted as an independent source.
        // The file is already saved: a note that cannot be written must not make the fetch count as failed and be tried again as a second copy.
        await patchJudgement(this.deps.writer, this.deps.root, cacheIdFor(sha256(bytes)), { origin_url: url, via_report: file }, this.deps.now).catch(() => undefined)
        return saved
      },
      onProgress: (results) => {
        for (const r of results) if (r.state === 'cross_site' && r.candidate) this.addCandidate(file, r.candidate)
        this.deps.emitLinks({ file, results })
      }
    })
    this.fetchers.set(file, fetcher)
    return fetcher
  }
  private addCandidate(file: string, url: string) {
    const set = this.candidates.get(file) ?? new Set<string>()
    set.add(url)
    this.candidates.set(file, set)
  }

  /** R-SRC-05: only links that appear in this report (or were produced by one of its redirects) may be requested. */
  async fetchLinks(file: string, urls: string[]): Promise<LinkResult[]> {
    const allowed = new Set((await this.links(file)).map((l) => l.url))
    const chosen = [...new Set(urls.map((u) => normalizeUrl(u)))].filter((u): u is string => !!u && allowed.has(u))
    if (new Set(urls.map((u) => normalizeUrl(u)).filter(Boolean)).size > MAX_LINKS_PER_FETCH) throw new Error(`At most ${MAX_LINKS_PER_FETCH} links can be fetched at once`)
    if (!chosen.length || this.disposed) return this.fetchers.get(file)?.list() ?? []
    return this.fetcherFor(file).fetch(chosen)
  }

  /** What the fetches of one report have found so far. */
  linkResults(file: string): LinkResult[] {
    return this.fetchers.get(file)?.list() ?? []
  }

  /** Stops the fetches of one report; without a file, of all of them. */
  cancelLinks(file?: string): void {
    if (file !== undefined) this.fetchers.get(file)?.cancel()
    else for (const f of this.fetchers.values()) f.cancel()
  }

  dispose(): void {
    this.disposed = true
    for (const f of this.fetchers.values()) f.dispose()
  }
}
