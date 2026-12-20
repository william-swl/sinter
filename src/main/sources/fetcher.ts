import { lookup as lookupCallback } from 'node:dns'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { Agent, fetch as undiciFetch } from 'undici'
import { MAX_LINK_BYTES, type LinkResult } from '../../shared/sources'
import { documentExtension } from '../ingest/detect'
import { decodeHtml, webPageToRaw } from '../ingest/html'
import { normalizeUrl } from './links'

export const MAX_BYTES = MAX_LINK_BYTES
export const TIMEOUT_MS = 20_000
export const CONCURRENCY = 3
export const MAX_HOPS = 5
/** A generic, fixed identity: many sites refuse a bare product name outright. It carries no login state. */
export const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Sinter'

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
  now?: () => Date
}

/** Expand any IPv6 text form (compressed, dotted tail) into its eight 16-bit groups. */
function ipv6Groups(a: string): number[] {
  let text = a.split('%')[0]!
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text)
  if (dotted) {
    const [, w, x, y, z] = dotted.map(Number) as [number, number, number, number, number, number]
    text = text.slice(0, dotted.index) + ((w << 8) | x).toString(16) + ':' + ((y << 8) | z).toString(16)
  }
  const [head = '', tail] = text.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const fill = tail === undefined ? [] : Array<string>(8 - left.length - right.length).fill('0')
  return [...left, ...fill, ...right].map((g) => parseInt(g, 16))
}

/** True for addresses a public page can never legitimately live at. */
export function isPrivateAddress(address: string): boolean {
  const a = address.toLowerCase().replace(/^\[|\]$/g, '')
  if (isIP(a) === 4) {
    const [p, q] = a.split('.').map(Number) as [number, number]
    return p === 0 || p === 10 || p === 127 || (p === 169 && q === 254) || (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168) || (p === 100 && q >= 64 && q <= 127) || p >= 224
  }
  if (isIP(a) === 6) {
    const g = ipv6Groups(a)
    const v4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
    // ::/96 (unspecified, loopback, IPv4-compatible) and ::ffff:0:0/96 (IPv4-mapped) carry an IPv4 address.
    if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0 || g[5] === 0xffff)) return g[5] === 0 ? true : isPrivateAddress(v4(g[6]!, g[7]!))
    // 64:ff9b::/96 (NAT64) and 2002::/16 (6to4) embed one too.
    if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return isPrivateAddress(v4(g[6]!, g[7]!))
    if (g[0] === 0x2002) return isPrivateAddress(v4(g[1]!, g[2]!))
    return (g[0]! & 0xfe00) === 0xfc00 || (g[0]! & 0xffc0) === 0xfe80 || (g[0]! & 0xffc0) === 0xfec0 || (g[0]! & 0xff00) === 0xff00
  }
  return false
}
/**
 * R-SRC-05: the address that was checked is the address that is connected to. The socket's own
 * name lookup refuses private results, so a name that changes its answer between the check and
 * the request (DNS rebinding) cannot reach the local network.
 */
const PRIVATE_LOOKUP = 'SINTER_PRIVATE_ADDRESS'
const pinnedAgent = new Agent({
  connect: {
    lookup: (host, options, callback) => {
      lookupCallback(host, { ...options, all: true }, (err, addresses) => {
        const list = addresses as unknown as { address: string; family: number }[] | undefined
        if (err || !list) return (callback as (e: Error | null) => void)(err)
        if (!list.length || list.some((x) => isPrivateAddress(x.address))) {
          return (callback as (e: Error) => void)(Object.assign(new Error('private_address'), { code: PRIVATE_LOOKUP }))
        }
        if (options.all) (callback as (e: null, a: typeof list) => void)(null, list)
        else (callback as (e: null, a: string, f: number) => void)(null, list[0]!.address, list[0]!.family)
      })
    }
  }
})
export const pinnedFetch = ((url, init) => undiciFetch(url, { ...init, dispatcher: pinnedAgent }) as unknown as Promise<Response>) as NonNullable<FetchDeps['fetch']>
export const isPrivateLookup = (e: unknown): boolean => {
  for (let c = e as { code?: string; cause?: unknown } | undefined, i = 0; c && i < 4; c = c.cause as typeof c, i++) if (c.code === PRIVATE_LOOKUP) return true
  return false
}

/** R-SRC-05: whether a link points at the public internet (no credentials, no local names, no private addresses). Used before the browser fetches a link on the person's behalf. */
export async function isPublicLink(link: string, resolve: (host: string) => Promise<string[]> = (h) => lookup(h, { all: true }).then((r) => r.map((x) => x.address))): Promise<boolean> {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return false
  }
  if (url.username || url.password) return false
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (BLOCKED_NAME.test(host) || isPrivateAddress(host)) return false
  if (isIP(host)) return true
  const addresses = await resolve(host).catch(() => [] as string[])
  return addresses.length > 0 && !addresses.some(isPrivateAddress)
}

const PASSWORD_FORM = /<input[^>]+type\s*=\s*["']?password/i
/** A 200 page is a login wall only when it is little more than the form; an article with a comment or newsletter login box is kept. */
function isLoginPage(html: string): boolean {
  if (!PASSWORD_FORM.test(html)) return false
  const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  return text.length < 600
}
const BLOCKED_NAME = /(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/i

/** Same host (www aside) and port; moving from https down to http is a different site, going up to https is not. */
const sameSite = (a: URL, b: URL) => a.hostname.replace(/^www\./, '') === b.hostname.replace(/^www\./, '') && a.port === b.port && (a.protocol === b.protocol || b.protocol === 'https:')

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
  /** One controller per `fetch()` call, so a new batch is never affected by cancelling an older one. */
  private readonly batches = new Set<AbortController>()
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
    const batch = new AbortController()
    if (this.disposed) batch.abort()
    this.batches.add(batch)
    // An address another batch is already waiting for or fetching is left to that batch: it is neither reset nor requested twice.
    const queue = [...new Set(urls.map((u) => normalizeUrl(u)).filter((u): u is string => !!u))].filter((u) => {
      const state = this.results.get(u)?.state
      return state !== 'queued' && state !== 'fetching'
    })
    for (const url of queue) this.set({ url, state: 'queued' })
    const workers = Array.from({ length: Math.min(this.deps.concurrency, queue.length) }, async () => {
      for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
        if (batch.signal.aborted) this.set({ url, state: 'cancelled' })
        else await this.one(url, batch.signal)
      }
    })
    try {
      await Promise.all(workers)
    } finally {
      this.batches.delete(batch)
    }
    return this.list()
  }

  retry(url: string): Promise<LinkResult[]> {
    return this.fetch([url])
  }

  /** Stops in-flight requests and leaves queued ones cancelled. */
  cancel(): void {
    for (const batch of this.batches) batch.abort()
  }

  /** The project was closed or switched: stop everything and never save again. */
  dispose(): void {
    this.disposed = true
    this.cancel()
  }

  /** Highest number of requests that were running at once (for tests and diagnostics). */
  peak = 0

  private set(result: LinkResult): void {
    if (this.disposed) return
    this.results.set(result.url, result)
    this.deps.onProgress?.(this.list())
  }

  private async one(url: string, cancelled: AbortSignal): Promise<void> {
    this.active++
    this.peak = Math.max(this.peak, this.active)
    this.set({ url, state: 'fetching' })
    try {
      this.set({ url, state: 'done', saved: await this.run(url, cancelled) })
    } catch (e) {
      if (e instanceof Stop) this.set({ url, state: e.state, ...(e.detail ? { detail: e.detail } : {}), ...(e.state === 'cross_site' ? { candidate: e.detail } : {}) })
      else this.set({ url, state: cancelled.aborted ? 'cancelled' : 'failed', detail: (e as Error).message })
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

  private async run(start: string, cancelled: AbortSignal): Promise<string> {
    const doFetch = this.deps.fetch ?? pinnedFetch
    let current = new URL(start)
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      await this.checkTarget(current)
      const timeout = AbortSignal.timeout(this.deps.timeoutMs)
      const signal = AbortSignal.any([cancelled, timeout])
      let response: Response
      try {
        response = await doFetch(current.toString(), { signal, redirect: 'manual', headers: { accept: 'text/html,application/pdf;q=0.9,*/*;q=0.5', 'user-agent': USER_AGENT } })
      } catch (e) {
        if (cancelled.aborted) throw new Stop('cancelled')
        if (timeout.aborted) throw new Stop('failed', 'timeout')
        if (isPrivateLookup(e)) throw new Stop('failed', 'private_address')
        throw e
      }
      if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
        await response.body?.cancel().catch(() => {})
        let next: URL
        try {
          next = new URL(response.headers.get('location')!, current)
        } catch {
          throw new Stop('failed', 'bad_redirect')
        }
        if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new Stop('failed', 'unsupported_redirect')
        if (!sameSite(current, next)) throw new Stop('cross_site', normalizeUrl(next.toString()) ?? next.toString())
        current = next
        continue
      }
      // R-SRC-05: whatever is not going to be read is released at once, so no connection stays tied up by an error page.
      if (response.status === 401) {
        await response.body?.cancel().catch(() => {})
        throw new Stop('login_required', '401')
      }
      if (response.status === 403) {
        // A 403 is a login wall only when the page asks for a password; otherwise the site is refusing a robot.
        const page = await this.read(response, signal, timeout, cancelled).catch(() => Buffer.alloc(0))
        throw new Stop(PASSWORD_FORM.test(page.toString('utf-8', 0, 200_000)) ? 'login_required' : 'failed', '403')
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        throw new Stop('failed', String(response.status))
      }
      const bytes = await this.read(response, signal, timeout, cancelled)
      const extension = await documentExtension(bytes)
      if (extension === '.html' && isLoginPage(bytes.toString('utf-8', 0, 200_000))) throw new Stop('login_required', 'password_form')
      if (this.disposed) throw new Stop('cancelled')
      // R-SRC-05: a web page is stored as Markdown with its source (R-ING-23); documents keep their own format.
      if (extension === '.html') {
        const page = webPageToRaw(decodeHtml(bytes, response.headers.get('content-type')), { url: current.toString(), fallbackTitle: fileName(current), retrievedAt: (this.deps.now?.() ?? new Date()).toISOString() })
        return this.deps.save(`${fileName(current)}.md`, Buffer.from(page.markdown), current.toString())
      }
      return this.deps.save(`${fileName(current)}${extension}`, bytes, current.toString())
    }
    throw new Stop('failed', 'too_many_redirects')
  }

  private async read(response: Response, signal: AbortSignal, timeout: AbortSignal, cancelled: AbortSignal): Promise<Buffer> {
    const declared = Number(response.headers.get('content-length') ?? 0)
    if (declared > this.deps.maxBytes) {
      await response.body?.cancel().catch(() => {})
      throw new Stop('failed', 'too_large')
    }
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
      if (cancelled.aborted) throw new Stop('cancelled')
      if (timeout.aborted) throw new Stop('failed', 'timeout')
      throw e
    }
    return Buffer.concat(chunks)
  }
}
