// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { splitFrontmatter } from '../../../src/main/fs/frontmatter'
import { extractLinks } from '../../../src/main/sources/links'
import { createServer } from 'node:http'
import { USER_AGENT, isPrivateAddress, isPrivateLookup, LinkFetcher, pinnedFetch, type FetchDeps } from '../../../src/main/sources/fetcher'
import { makePdf, textPage } from '../../fixtures/make-pdf'

type Handler = (url: string, signal: AbortSignal) => Response | Promise<Response>
const html = (body = '<html><body><p>Readable page.</p></body></html>') => new Response(body, { status: 200, headers: { 'content-type': 'text/html' } })

function harness(handler: Handler, extra: Partial<FetchDeps> = {}) {
  const requests: string[] = []
  const saved: { name: string; url: string }[] = []
  const lookups: string[] = []
  const fetcher = new LinkFetcher({
    fetch: async (url, init) => {
      requests.push(url)
      return handler(url, init.signal)
    },
    resolveHost: async (host) => {
      lookups.push(host)
      return host.startsWith('internal-') ? ['10.0.0.5'] : ['93.184.216.34']
    },
    save: async (name, _bytes, url) => {
      saved.push({ name, url })
      return `raw/${name}`
    },
    ...extra
  })
  return { fetcher, requests, saved, lookups }
}

describe('batch link fetch', () => {
  it('[R-SRC-05] requests exactly the selected links and nothing else', async () => {
    const h = harness(() => html())
    await h.fetcher.fetch([])
    expect(h.requests).toEqual([])
    const out = await h.fetcher.fetch(['https://a.example/1', 'https://a.example/1#again', 'https://b.example/2'])
    expect(h.requests.sort()).toEqual(['https://a.example/1', 'https://b.example/2'])
    expect(out.map((r) => [r.url, r.state, r.saved])).toEqual([
      ['https://a.example/1', 'done', 'raw/a-example-1.md'],
      ['https://b.example/2', 'done', 'raw/b-example-2.md']
    ])
  })

  it('[R-SRC-05] a fetched web page is stored as Markdown that starts with where it came from; the page’s own address is not one of its links', async () => {
    const stored: { name: string; text: string }[] = []
    const h = harness(
      () =>
        new Response('<html><head><title>Knobs paper</title></head><body><article><h1>Knobs</h1><p>Knobs drive pairing. See <a href="https://ref.example/x">ref</a>.</p><p>' + 'More text. '.repeat(40) + '</p></article></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' }
        }),
      { save: async (name, bytes) => (stored.push({ name, text: bytes.toString('utf-8') }), `raw/${name}`), now: () => new Date('2026-12-13T09:00:00Z') }
    )
    await h.fetcher.fetch(['https://blog.example/knobs'])
    expect(stored.map((s) => s.name)).toEqual(['blog-example-knobs.md'])
    const { yaml, body } = splitFrontmatter(stored[0]!.text)
    expect(parse(yaml!)).toEqual({ source_url: 'https://blog.example/knobs', title: 'Knobs paper', retrieved_at: '2026-12-13T09:00:00.000Z' })
    expect(body).toContain('Knobs drive pairing')
    expect(body).not.toContain('<article>')
    expect(extractLinks(stored[0]!.text).map((l) => l.url)).toEqual(['https://ref.example/x'])
  })

  it('[R-SRC-05] stores a PDF as .pdf by its bytes and sends no cookies or credentials', async () => {
    const seen: Record<string, string>[] = []
    const f = new LinkFetcher({
      fetch: async (_u, init) => {
        seen.push(init.headers)
        return new Response(Buffer.from(makePdf([textPage('Hello')])), { status: 200 })
      },
      resolveHost: async () => ['93.184.216.34'],
      save: async (name) => `raw/${name}`
    })
    const out = await f.fetch(['https://a.example/paper'])
    expect(out[0]).toMatchObject({ state: 'done', saved: 'raw/a-example-paper.pdf' })
    expect(Object.keys(seen[0]!).sort()).toEqual(['accept', 'user-agent'])
    expect(seen[0]!['user-agent']).toBe(USER_AGENT)
    expect(USER_AGENT).toMatch(/^Mozilla\/5\.0 .*Sinter$/)
  })

  it('[R-SRC-05] follows a same-site redirect but lists a cross-site one as a new candidate without fetching it', async () => {
    const h = harness((url) => {
      if (url === 'http://a.example/x') return new Response(null, { status: 301, headers: { location: 'https://www.a.example/y' } })
      if (url === 'https://www.a.example/y') return html()
      return new Response(null, { status: 302, headers: { location: 'https://publisher.example/abc' } })
    })
    const out = await h.fetcher.fetch(['http://a.example/x', 'https://doi.example/10.1/abc'])
    expect(out.find((r) => r.url === 'http://a.example/x')).toMatchObject({ state: 'done' })
    expect(out.find((r) => r.url === 'https://doi.example/10.1/abc')).toMatchObject({ state: 'cross_site', candidate: 'https://publisher.example/abc' })
    expect(h.requests).not.toContain('https://publisher.example/abc')
  })

  it('[R-SRC-05] refuses local and private targets before any request, including names that resolve to them', async () => {
    const h = harness(() => html())
    const urls = [
      'http://localhost:3000/a',
      'http://127.0.0.1/a',
      'http://[::1]/a',
      'http://169.254.169.254/latest/meta-data',
      'http://192.168.1.10/a',
      'http://printer.local/a',
      'http://internal-wiki.example/a'
    ]
    const out = await h.fetcher.fetch(urls)
    expect(out.every((r) => r.state === 'failed' && r.detail === 'private_address')).toBe(true)
    expect(h.requests).toEqual([])
    expect(isPrivateAddress('172.16.0.1')).toBe(true)
    expect(isPrivateAddress('172.32.0.1')).toBe(false)
    expect(isPrivateAddress('::ffff:10.0.0.1')).toBe(true)
    expect(isPrivateAddress('fd00::1')).toBe(true)
    expect(isPrivateAddress('93.184.216.34')).toBe(false)
    // WHATWG URL rewrites [::ffff:127.0.0.1] to hex groups; every spelling must stay blocked.
    for (const a of ['::ffff:7f00:1', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:7f00:1', '0:0:0:0:0:0:0:1', '64:ff9b::7f00:1', '::127.0.0.1', '2002:7f00:1::', 'fec0::1', 'fe80::1%en0']) {
      expect(isPrivateAddress(a), a).toBe(true)
    }
    expect(isPrivateAddress('::ffff:5db8:d822')).toBe(false)
    expect(isPrivateAddress('2606:4700::1111')).toBe(false)
    const mapped = await harness(() => html()).fetcher.fetch(['http://[::ffff:127.0.0.1]/a', 'http://[::ffff:169.254.169.254]/a'])
    expect(mapped.every((r) => r.state === 'failed' && r.detail === 'private_address')).toBe(true)
  })

  it('[R-SRC-05] the real connection refuses a name that resolves to a private address, so rebinding cannot slip past the check', async () => {
    let hit = false
    const server = createServer((_, res) => ((hit = true), res.end('secret')))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const port = (server.address() as { port: number }).port
    try {
      const err = await pinnedFetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(2000), redirect: 'manual', headers: {} }).catch((e: unknown) => e)
      expect(isPrivateLookup(err)).toBe(true)
      expect(hit).toBe(false)
    } finally {
      server.close()
    }
  })

  it('[R-SRC-05] a redirect with an unusable address fails that link only; a move to another port or from https down to http is a different site', async () => {
    const h = harness((url) => {
      if (url.endsWith('/bad')) return new Response(null, { status: 302, headers: { location: 'http://[::1' } })
      if (url.endsWith('/port')) return new Response(null, { status: 302, headers: { location: 'https://a.example:8443/x' } })
      if (url.endsWith('/down')) return new Response(null, { status: 302, headers: { location: 'http://a.example/x' } })
      return html()
    })
    const out = await h.fetcher.fetch(['https://a.example/bad', 'https://a.example/port', 'https://a.example/down'])
    expect(out.find((r) => r.url.endsWith('/bad'))).toMatchObject({ state: 'failed', detail: 'bad_redirect' })
    expect(out.find((r) => r.url.endsWith('/port'))).toMatchObject({ state: 'cross_site' })
    expect(out.find((r) => r.url.endsWith('/down'))).toMatchObject({ state: 'cross_site' })
  })

  it('[R-SRC-05] a redirect to localhost is never followed, and a same-site hop that now resolves privately is refused', async () => {
    const h = harness((url) => (url.includes('start') ? new Response(null, { status: 302, headers: { location: 'http://localhost/secret' } }) : html()))
    expect((await h.fetcher.fetch(['https://a.example/start']))[0]).toMatchObject({ state: 'cross_site' })
    expect(h.requests).toEqual(['https://a.example/start'])
    let calls = 0
    const rebinding = harness((url) => (url.endsWith('/start') ? new Response(null, { status: 302, headers: { location: 'https://a.example/next' } }) : html()), {
      resolveHost: async () => (++calls === 1 ? ['93.184.216.34'] : ['10.0.0.9'])
    })
    expect((await rebinding.fetcher.fetch(['https://a.example/start']))[0]).toMatchObject({ state: 'failed', detail: 'private_address' })
    expect(rebinding.requests).toEqual(['https://a.example/start'])
  })

  it('[R-SRC-05] login walls are reported for manual opening, other failures keep their reason, successes are kept', async () => {
    const h = harness((url) => {
      if (url.endsWith('/401')) return new Response('no', { status: 401 })
      if (url.endsWith('/form')) return html('<html><form><input type="password" name="p"></form></html>')
      if (url.endsWith('/404')) return new Response('gone', { status: 404 })
      return html()
    })
    const out = await h.fetcher.fetch(['https://a.example/ok', 'https://a.example/401', 'https://a.example/form', 'https://a.example/404'])
    expect(out.map((r) => [r.url.split('/').pop(), r.state, r.detail])).toEqual([
      ['ok', 'done', undefined],
      ['401', 'login_required', '401'],
      ['form', 'login_required', 'password_form'],
      ['404', 'failed', '404']
    ])
    expect(h.saved).toHaveLength(1)
    const again = await h.fetcher.retry('https://a.example/404')
    expect(again.find((r) => r.url.endsWith('/404'))).toMatchObject({ state: 'failed' })
    expect(again.find((r) => r.url.endsWith('/ok'))).toMatchObject({ state: 'done' })
  })

  it('[R-SRC-05] the body of an error answer (401 or any non-200) is released, not left open', async () => {
    let cancelled = 0
    const answer = (status: number) =>
      new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('x'.repeat(100))), cancel: () => void cancelled++ }), { status })
    const h = harness((url) => answer(url.includes('/401') ? 401 : 404))
    await h.fetcher.fetch(['https://a.example/401', 'https://a.example/404'])
    expect(cancelled).toBe(2)
  })

  it('[R-SRC-05] enforces the size limit, the time limit and the concurrency limit', async () => {
    const big = harness(() => new Response(Buffer.alloc(2000), { status: 200 }), { maxBytes: 1000 })
    expect((await big.fetcher.fetch(['https://a.example/big']))[0]).toMatchObject({ state: 'failed', detail: 'too_large' })
    const slow = harness((_u, signal) => new Promise<Response>((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted')))), { timeoutMs: 80 })
    expect((await slow.fetcher.fetch(['https://a.example/slow']))[0]).toMatchObject({ state: 'failed', detail: 'timeout' })
    let running = 0
    let peak = 0
    const many = harness(async () => {
      running++
      peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, 20))
      running--
      return html()
    })
    await many.fetcher.fetch(Array.from({ length: 8 }, (_, i) => `https://a.example/${i}`))
    expect(peak).toBe(3)
    expect(many.fetcher.peak).toBe(3)
  })

  it('[R-SRC-05] cancelling stops in-flight requests, marks queued ones cancelled and makes no further requests', async () => {
    const h = harness((_u, signal) => new Promise<Response>((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted')))), { concurrency: 1 })
    const run = h.fetcher.fetch(['https://a.example/1', 'https://a.example/2', 'https://a.example/3'])
    await new Promise((r) => setTimeout(r, 30))
    h.fetcher.cancel()
    const out = await run
    expect(out.map((r) => r.state)).toEqual(['cancelled', 'cancelled', 'cancelled'])
    expect(h.requests).toEqual(['https://a.example/1'])
    expect(h.saved).toEqual([])
  })

  it('[R-SRC-05] a cancelled item can be retried afterwards', async () => {
    let hang = true
    const h = harness((_u, signal) => (hang ? new Promise<Response>((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted')))) : html()))
    const run = h.fetcher.fetch(['https://a.example/1'])
    await new Promise((r) => setTimeout(r, 20))
    h.fetcher.cancel()
    expect((await run)[0]!.state).toBe('cancelled')
    hang = false
    expect((await h.fetcher.retry('https://a.example/1'))[0]).toMatchObject({ state: 'done' })
  })

  it('[R-SRC-05] cancelling one batch and starting another straight away leaves the old items cancelled and the new one running', async () => {
    const h = harness((url, signal) => (url.includes('/old') ? new Promise<Response>((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted')))) : html()), { concurrency: 1 })
    const old = h.fetcher.fetch(['https://a.example/old1', 'https://a.example/old2'])
    await new Promise((r) => setTimeout(r, 20))
    h.fetcher.cancel()
    const fresh = h.fetcher.fetch(['https://a.example/new'])
    await Promise.all([old, fresh])
    const byUrl = Object.fromEntries(h.fetcher.list().map((r) => [r.url, r.state]))
    expect(byUrl).toEqual({ 'https://a.example/old1': 'cancelled', 'https://a.example/old2': 'cancelled', 'https://a.example/new': 'done' })
    expect(h.requests).not.toContain('https://a.example/old2')
  })

  it('[R-SRC-05] a long article with a login box is kept; only a page that is little more than the form is a login wall', async () => {
    const article = `<html><body><article>${'<p>Readable paragraph of the article text.</p>'.repeat(40)}</article><form><input type="password"></form></body></html>`
    const h = harness(() => html(article))
    expect((await h.fetcher.fetch(['https://a.example/long']))[0]).toMatchObject({ state: 'done' })
  })

  it('[R-SRC-05] a 403 is a login wall only when the page asks for a password; otherwise it is a refusal with its status', async () => {
    const h = harness((url) => (url.endsWith('/wall') ? new Response('<input type="password">', { status: 403 }) : new Response('Access denied', { status: 403 })))
    const out = await h.fetcher.fetch(['https://a.example/wall', 'https://a.example/blocked'])
    expect(out.find((r) => r.url.endsWith('/wall'))).toMatchObject({ state: 'login_required', detail: '403' })
    expect(out.find((r) => r.url.endsWith('/blocked'))).toMatchObject({ state: 'failed', detail: '403' })
  })

  it('[R-SRC-05] after dispose (project closed) nothing more is saved or requested', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const h = harness(async () => {
      await gate
      return html()
    }, { concurrency: 1 })
    const run = h.fetcher.fetch(['https://a.example/1', 'https://a.example/2'])
    await new Promise((r) => setTimeout(r, 20))
    h.fetcher.dispose()
    release()
    await run
    expect(h.saved).toEqual([])
    expect(h.requests).toEqual(['https://a.example/1'])
  })
})

describe('link extraction', () => {
  it('[R-SRC-05] an address inside a code block or between backticks is an example, not a reference', () => {
    const text = 'See https://real.example/a for it.\n\n```sh\ncurl https://code.example/b\n```\n\nRun `curl https://inline.example/c` first.\n'
    expect(extractLinks(text).map((l) => l.url)).toEqual(['https://real.example/a'])
  })
})
