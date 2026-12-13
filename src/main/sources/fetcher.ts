import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import type { LinkResult } from '../../shared/sources'
import { documentExtension } from '../ingest/detect'
import { normalizeUrl } from './links'

export const MAX_BYTES = 5 * 1024 * 1024
export const TIMEOUT_MS = 20_000
export const CONCURRENCY = 3
export const MAX_HOPS = 5

export interface FetchDeps {
  /** Plain network fetch: no browser session, no cookies. Tests replace it. */
  fetch?: (url: string, init: { signal: AbortSignal; redirect: 'manual'; headers: Record<string, string> }) => Promise<Response>
  resolveHost?: (host: string) => Promise<string[]>
  /** Store a fetched document under raw/ and return its raw/ path. */
  save: (name: string, bytes: Buffer, url: string) => Promise<string>
  onProgress?: (results: LinkResult[]) => void
  maxBytes?: number
  timeoutMs?: number
  concurrency?: number
}

/** True for addresses a public page can never legitimately live at. */
export function isPrivateAddress(address: string): boolean {
  const a = address.toLowerCase().replace(/^\[|\]$/g, '')
  if (isIP(a) === 4) {
    const [p, q] = a.split('.').map(Number) as [number, number]
    return p === 0 || p === 10 || p === 127 || (p === 169 && q === 254) || (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168) || (p === 100 && q >= 64 && q <= 127) || p >= 224
  }
  if (isIP(a) === 6) {
    if (a === '::' || a === '::1') return true
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a)
    if (mapped) return isPrivateAddress(mapped[1]!)
    return /^f[cd]/.test(a) || /^fe[89ab]/.test(a) || a.startsWith('ff')
  }
  return false
}
const BLOCKED_NAME = /(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/i

const sameSite = (a: URL, b: URL) => a.hostname.replace(/^www\./, '') === b.hostname.replace(/^www\./, '')

function fileName(url: URL): string {
  const base = `${url.hostname}${url.pathname}`.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80)
  return base || 'page'
}

class Stop extends Error {
  constructor(readonly state: LinkResult['state'], readonly detail?: string) {
    super(detail ?? state)
  }
}

/**
 * R-SRC-05: fetches only the links it is handed, one at a time per task, without any login state.
 * Every hop is checked; a redirect to another site is returned as a new candidate instead of being followed.
 */
export class LinkFetcher {
  private readonly results = new Map<string, LinkResult>()
  private controller = new AbortController()
  private disposed = false
  private active = 0
  private readonly deps: Required<Pick<FetchDeps, 'maxBytes' | 'timeoutMs' | 'concurrency'>> & FetchDeps

  constructor(deps: FetchDeps) {
    this.deps = { maxBytes: MAX_BYTES, timeoutMs: TIMEOUT_MS, concurrency: CONCURRENCY, ...deps }
  }

  list(): LinkResult[] {
    return [...this.results.values()]
  }

  /** Fetches the given addresses (and nothing else); resolves when all of them have an outcome. */
  async fetch(urls: string[]): Promise<LinkResult[]> {
    if (this.controller.signal.aborted && !this.disposed) this.controller = new AbortController()
    const queue = [...new Set(urls.map((u) => normalizeUrl(u)).filter((u): u is string => !!u))]
    for (const url of queue) this.set({ url, state: 'queued' })
    const workers = Array.from({ length: Math.min(this.deps.concurrency, queue.length) }, async () => {
      for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
        if (this.controller.signal.aborted) this.set({ url, state: 'cancelled' })
        else await this.one(url)
      }
    })
    await Promise.all(workers)
    return this.list()
  }

  retry(url: string): Promise<LinkResult[]> {
    return this.fetch([url])
  }

  /** Stops in-flight requests and leaves queued ones cancelled. */
  cancel(): void {
    this.controller.abort()
  }

  /** The project was closed or switched: stop everything and never save again. */
  dispose(): void {
    this.disposed = true
    this.controller.abort()
  }

  /** Highest number of requests that were running at once (for tests and diagnostics). */
  peak = 0

  private set(result: LinkResult): void {
    if (this.disposed) return
    this.results.set(result.url, result)
    this.deps.onProgress?.(this.list())
  }

  private async one(url: string): Promise<void> {
    this.active++
    this.peak = Math.max(this.peak, this.active)
    this.set({ url, state: 'fetching' })
    try {
      this.set({ url, state: 'done', saved: await this.run(url) })
    } catch (e) {
      if (e instanceof Stop) this.set({ url, state: e.state, ...(e.detail ? { detail: e.detail } : {}), ...(e.state === 'cross_site' ? { candidate: e.detail } : {}) })
      else this.set({ url, state: this.controller.signal.aborted ? 'cancelled' : 'failed', detail: (e as Error).message })
    } finally {
      this.active--
    }
  }

  private async checkTarget(url: URL): Promise<void> {
    if (url.username || url.password) throw new Stop('failed', 'credentials_in_url')
    const host = url.hostname.replace(/^\[|\]$/g, '')
    if (BLOCKED_NAME.test(host) || isPrivateAddress(host)) throw new Stop('failed', 'private_address')
    if (isIP(host)) return
    const addresses = await (this.deps.resolveHost ?? ((h: string) => lookup(h, { all: true }).then((r) => r.map((x) => x.address))))(host)
    if (!addresses.length || addresses.some(isPrivateAddress)) throw new Stop('failed', 'private_address')
  }

  private async run(start: string): Promise<string> {
    const doFetch = this.deps.fetch ?? ((u, init) => fetch(u, init))
    let current = new URL(start)
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      await this.checkTarget(current)
      const timeout = AbortSignal.timeout(this.deps.timeoutMs)
      const signal = AbortSignal.any([this.controller.signal, timeout])
      let response: Response
      try {
        response = await doFetch(current.toString(), { signal, redirect: 'manual', headers: { accept: 'text/html,application/pdf;q=0.9,*/*;q=0.5', 'user-agent': 'Sinter' } })
      } catch (e) {
        if (this.controller.signal.aborted) throw new Stop('cancelled')
        if (timeout.aborted) throw new Stop('failed', 'timeout')
        throw e
      }
      if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
        const next = new URL(response.headers.get('location')!, current)
        await response.body?.cancel().catch(() => {})
        if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new Stop('failed', 'unsupported_redirect')
        if (!sameSite(current, next)) throw new Stop('cross_site', normalizeUrl(next.toString()) ?? next.toString())
        current = next
        continue
      }
      if (response.status === 401 || response.status === 403) throw new Stop('login_required', String(response.status))
      if (!response.ok) throw new Stop('failed', String(response.status))
      const bytes = await this.read(response, signal, timeout)
      const extension = await documentExtension(bytes)
      if (extension === '.html' && /<input[^>]+type\s*=\s*["']?password/i.test(bytes.toString('utf-8', 0, 200_000))) throw new Stop('login_required', 'password_form')
      if (this.disposed) throw new Stop('cancelled')
      return this.deps.save(`${fileName(current)}${extension}`, bytes, start)
    }
    throw new Stop('failed', 'too_many_redirects')
  }

  private async read(response: Response, signal: AbortSignal, timeout: AbortSignal): Promise<Buffer> {
    const declared = Number(response.headers.get('content-length') ?? 0)
    if (declared > this.deps.maxBytes) throw new Stop('failed', 'too_large')
    const chunks: Buffer[] = []
    let total = 0
    const reader = response.body?.getReader()
    if (!reader) return Buffer.alloc(0)
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > this.deps.maxBytes) {
          await reader.cancel()
          throw new Stop('failed', 'too_large')
        }
        chunks.push(Buffer.from(value))
        if (signal.aborted) throw new Error('aborted')
      }
    } catch (e) {
      if (e instanceof Stop) throw e
      if (this.controller.signal.aborted) throw new Stop('cancelled')
      if (timeout.aborted) throw new Stop('failed', 'timeout')
      throw e
    }
    return Buffer.concat(chunks)
  }
}
