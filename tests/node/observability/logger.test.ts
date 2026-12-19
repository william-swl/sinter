// @vitest-environment node
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLogger, LOGS_DIR, logFileName, pruneLogs, readLogs } from '../../../src/main/observability/logger'
import { REDACTED, sanitize } from '../../../src/main/observability/sanitizer'
import { currentTraceId, withTrace } from '../../../src/main/observability/trace'
import { tempDir, writeFiles } from '../helpers'

describe('logger failure', () => {
  it('[R-OBS-01] a log directory that cannot be written does not make flush() fail, so closing the workspace is not blocked', async () => {
    const { dir, cleanup } = await tempDir()
    try {
      await writeFiles(dir, { '.workbench/logs': 'a file where the directory should be' })
      const logger = createLogger({ root: dir, workspace: 'w', retentionDays: 7, maxBytes: 1e6 })
      logger.log('ui.action', { a: 1 })
      await expect(logger.flush()).resolves.toBeUndefined()
    } finally {
      await cleanup()
    }
  })
})

describe('sanitizer', () => {
  it('[R-OBS-03] redacts sensitive keys recursively, but keeps numeric token counts', () => {
    const out = sanitize({
      headers: { Authorization: 'Bearer abc', Cookie: 'sid=1', 'x-api-key': 'k' },
      nested: [{ refresh_token: 'r', client_secret: 's', password: 'p' }],
      usage: { input_tokens: 3420, cache_read_tokens: 2800 },
      model: 'gemini-2.5-flash'
    })
    expect(out).toEqual({
      headers: { Authorization: REDACTED, Cookie: REDACTED, 'x-api-key': REDACTED },
      nested: [{ refresh_token: REDACTED, client_secret: REDACTED, password: REDACTED }],
      usage: { input_tokens: 3420, cache_read_tokens: 2800 },
      model: 'gemini-2.5-flash'
    })
  })

  it('[R-OBS-04] redacts secret-shaped fragments inside any string', () => {
    expect(sanitize("curl -H 'x-api-key: sk-ant-abcdefghijklmnopqrstu'")).toBe(`curl -H 'x-api-key: ${REDACTED}'`)
    expect(sanitize({ prompt: 'use Bearer eyJhbGciOiJIUzI1NiJ9.payload and ghp_abcdefghijklmnopqrstuvwxyz AKIAABCDEFGHIJKLMNOP' })).toEqual({
      prompt: `use ${REDACTED} and ${REDACTED} ${REDACTED}`
    })
    expect(sanitize('sk-short')).toBe('sk-short')
  })

  it('[R-OBS-04] redacts Gemini keys, JWTs and credentials embedded in URLs, and survives circular objects', () => {
    const gemini = 'AIza' + 'A'.repeat(35)
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.c2lnbmF0dXJlMTIz'
    expect(sanitize(`key=${gemini} jwt=${jwt} url=https://bob:hunter2@host.example/a`)).toBe(`key=${REDACTED} jwt=${REDACTED} url=https://${REDACTED}@host.example/a`)
    const loop: Record<string, unknown> = { name: 'x', list: [] }
    loop.self = loop
    ;(loop.list as unknown[]).push(loop)
    const shared = { n: 1 }
    expect(sanitize(loop)).toEqual({ name: 'x', list: ['[Circular]'], self: '[Circular]' })
    expect(sanitize({ a: shared, b: shared })).toEqual({ a: { n: 1 }, b: { n: 1 } })
  })

  it('[R-OBS-04] removes image payloads and temporary image paths from any log value', () => {
    const base64 = 'A'.repeat(120)
    expect(
      sanitize({
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'page' }, { type: 'image', mediaType: 'image/png', dataBase64: base64 }] },
          { role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${base64}` } }] }
        ],
        note: `/var/folders/x/sinter-images-abc/image-1.png and data:image/png;base64,${base64}`
      })
    ).toEqual({
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'page' }, { type: 'image', mediaType: 'image/png', dataBase64: REDACTED }] },
        { role: 'user', content: [{ type: 'image_url', image_url: { url: REDACTED } }] }
      ],
      note: `${REDACTED} and ${REDACTED}`
    })
  })
})

describe('trace ids', () => {
  it('[R-OBS-02] propagate across awaits and are kept by nested withTrace', async () => {
    const seen: (string | undefined)[] = []
    await withTrace(async () => {
      seen.push(currentTraceId())
      await new Promise((r) => setTimeout(r, 1))
      seen.push(currentTraceId())
      await withTrace(async () => seen.push(currentTraceId()), 'tr_other')
    }, 'tr_outer')
    expect(seen).toEqual(['tr_outer', 'tr_outer', 'tr_outer'])
    expect(currentTraceId()).toBeUndefined()
  })
})

describe('logger', () => {
  let dir: string
  let cleanup: () => Promise<void>
  beforeEach(async () => ({ dir, cleanup } = await tempDir()))
  afterEach(() => cleanup())

  const readLines = async (name: string) =>
    (await readFile(join(dir, LOGS_DIR, name), 'utf-8')).trim().split('\n').map((l) => JSON.parse(l))

  it('[R-OBS-01] writes the documented event shape with a sanitized payload', async () => {
    const logger = createLogger({ root: dir, workspace: 'ws', retentionDays: 7, maxBytes: 1e9, now: () => new Date('2026-12-12T17:10:04.218Z') })
    withTrace(() => logger.log('llm.call', { api_key: 'secret', usage: { input_tokens: 1 } }), 'tr_1')
    logger.log('ui.action', { action: 'open' }, { actor: 'user' })
    await logger.flush()
    const [a, b] = await readLines('2026-12-12.jsonl')
    expect(a).toEqual({ ts: '2026-12-12T17:10:04.218Z', trace_id: 'tr_1', event: 'llm.call', workspace: 'ws', actor: 'system', payload: { api_key: REDACTED, usage: { input_tokens: 1 } } })
    expect(b.actor).toBe('user')
    expect(b.trace_id).toMatch(/^tr_[0-9A-Z]{26}$/)
  })

  it('[R-OBS-05] picks the file by UTC date and rolls over at midnight', async () => {
    expect(logFileName(new Date('2026-12-12T23:59:59Z'))).toBe('2026-12-12.jsonl')
    expect(logFileName(new Date('2026-12-13T00:00:00Z'))).toBe('2026-12-13.jsonl')
    let clock = new Date('2026-12-12T23:59:59Z')
    const logger = createLogger({ root: dir, workspace: 'ws', retentionDays: 7, maxBytes: 1e9, now: () => clock })
    logger.log('a')
    clock = new Date('2026-12-13T00:00:01Z')
    logger.log('b')
    await logger.flush()
    expect((await readdir(join(dir, LOGS_DIR))).sort()).toEqual(['2026-12-12.jsonl', '2026-12-13.jsonl'])
  })

  it('[R-OBS-06] keeps exactly retention_days days including today', async () => {
    const days = ['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-12']
    await writeFiles(dir, Object.fromEntries(days.map((d) => [`${LOGS_DIR}/${d}.jsonl`, '{}\n'])))
    const deleted = await pruneLogs(join(dir, LOGS_DIR), new Date('2026-12-12T10:00:00Z'), 7, 1e9)
    expect(deleted).toEqual(['2026-12-04.jsonl', '2026-12-05.jsonl'])
    expect((await readdir(join(dir, LOGS_DIR))).sort()).toEqual(['2026-12-06.jsonl', '2026-12-12.jsonl'])
  })

  it('[R-OBS-06] a missing log folder reads as empty, and a file another process already removed does not stop the pruning', async () => {
    expect(await readLogs(dir, false)).toEqual([])
    expect(await pruneLogs(join(dir, LOGS_DIR), new Date('2026-12-12T10:00:00Z'), 7, 1e9)).toEqual([])
    await writeFiles(dir, { [`${LOGS_DIR}/2026-12-01.jsonl`]: '{}\n', [`${LOGS_DIR}/2026-12-12.jsonl`]: '{}\n' })
    expect(await pruneLogs(join(dir, LOGS_DIR), new Date('2026-12-12T10:00:00Z'), 7, 1e9)).toEqual(['2026-12-01.jsonl'])
  })

  it('[R-OBS-07] deletes the oldest files until under the size cap, never today', async () => {
    await writeFiles(dir, {
      [`${LOGS_DIR}/2026-12-10.jsonl`]: 'x'.repeat(100),
      [`${LOGS_DIR}/2026-12-11.jsonl`]: 'x'.repeat(100),
      [`${LOGS_DIR}/2026-12-12.jsonl`]: 'x'.repeat(300),
      [`${LOGS_DIR}/notes.txt`]: 'not a log'
    })
    const deleted = await pruneLogs(join(dir, LOGS_DIR), new Date('2026-12-12T10:00:00Z'), 7, 350)
    expect(deleted).toEqual(['2026-12-10.jsonl', '2026-12-11.jsonl'])
    expect((await readdir(join(dir, LOGS_DIR))).sort()).toEqual(['2026-12-12.jsonl', 'notes.txt'])
  })
})
