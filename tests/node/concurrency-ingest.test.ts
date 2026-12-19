// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InternalWrites } from '../../src/main/fs/internal-writes'
import { Writer, atomicWrite } from '../../src/main/fs/writer'
import { decodeHtml } from '../../src/main/ingest/html'
import { markdownSections } from '../../src/main/ingest/sections'
import { sanitize } from '../../src/main/observability/sanitizer'
import { loginShellEnv, resetLoginShellEnv } from '../../src/main/providers/login-shell-env'
import { extractLinks } from '../../src/main/sources/links'
import { tempDir } from './helpers'

describe('write bookkeeping', () => {
  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => void ({ dir, cleanup } = await tempDir()))
  afterEach(() => cleanup())

  it('[R-FS-09] a write that failed leaves no registered hash behind, so the next real edit of that content is seen', async () => {
    const internal = new InternalWrites()
    const writer = new Writer(dir, internal, () => {}, async () => {
      throw new Error('disk full')
    })
    await expect(writer.commit([{ path: 'a.md', content: 'same' }], { actor: 'system', reason: 'x' })).rejects.toThrow('disk full')
    expect(internal.has('a.md')).toBe(false)
    const ok = new Writer(dir, internal, () => {}, atomicWrite)
    await ok.commit([{ path: 'a.md', content: 'same' }], { actor: 'system', reason: 'x' })
    expect(internal.has('a.md')).toBe(true)
  })

  it('[R-FS-09] a temporary-file name is forgotten after a while, so the list cannot grow for ever', () => {
    vi.useFakeTimers()
    try {
      const internal = new InternalWrites()
      internal.markTransient('.a.tmp1')
      expect(internal.isTransient('.a.tmp1')).toBe(true)
      vi.advanceTimersByTime(11 * 60_000)
      expect(internal.isTransient('.a.tmp1')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('diagnostic redaction', () => {
  it('[R-OBS-04] a secret under a sensitive key is hidden even inside an object, and other fields of an image part are still cleaned', () => {
    const out = sanitize({ apiKey: { value: 'sk-secret', parts: ['a', 'b'] }, n: 3 }) as { apiKey: { value: string; parts: string[] } }
    expect(JSON.stringify(out)).not.toContain('sk-secret')
    expect(out.apiKey.parts).toEqual(['[REDACTED]', '[REDACTED]'])
    const image = sanitize({ type: 'image', data: 'AAAA', note: 'key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' }) as { data: string; note: string }
    expect(image.data).toBe('[REDACTED]')
    expect(image.note).not.toContain('abcdefghijklmnopqrstuvwxyz')
  })
})

describe('login shell environment', () => {
  it('[R-PROV-18] a failed read is not kept for the session: after the pause it is tried again', async () => {
    vi.useFakeTimers()
    const before = process.env['SHELL']
    process.env['SHELL'] = '/nonexistent/shell'
    try {
      resetLoginShellEnv()
      const first = loginShellEnv()
      await vi.advanceTimersByTimeAsync(10)
      const env = await first
      expect(env['PATH']).toBe(process.env['PATH'])
      await vi.advanceTimersByTimeAsync(31_000)
      expect(loginShellEnv()).not.toBe(first)
    } finally {
      process.env['SHELL'] = before
      resetLoginShellEnv()
      vi.useRealTimers()
    }
  })
})

describe('document edges', () => {
  it('[R-ING-03] a # inside a fenced code block is a comment, not a heading', () => {
    const md = '# Title\n\nintro\n\n```python\n# not a heading\nx = 1\n```\n\n## Next\n\nbody\n'
    expect(markdownSections(md, 'T').sections.map((s) => s.title)).toEqual(['Title', 'Next'])
    expect(markdownSections('# A\n\n```x```\n\n# B\n', 'T').sections.map((s) => s.title)).toEqual(['A', 'B'])
  })

  it('[R-SRC-05] a one-line ```span``` does not hide the links after it', () => {
    const text = 'Use ```code``` first.\n\nThen see https://after.example/x for more.\n'
    expect(extractLinks(text).map((l) => l.url)).toEqual(['https://after.example/x'])
  })

  it('[R-ING-03] a charset declared far down a long head is still found', () => {
    const head = `<html><head><title>${'x'.repeat(5000)}</title><meta http-equiv="Content-Type" content="text/html; charset=gbk"></head>`
    const body = Buffer.concat([Buffer.from(head + '<body>', 'latin1'), Buffer.from([0xc4, 0xe3, 0xba, 0xc3])])
    expect(decodeHtml(body)).toContain('你好')
  })
})
