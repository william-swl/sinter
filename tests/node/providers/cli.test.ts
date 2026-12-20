// @vitest-environment node
import { createHash } from 'node:crypto'
import { access, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cliDialect } from '../../../src/shared/cli-dialect'
import { createCliProvider, renderTranscript } from '../../../src/main/providers/cli'
import { loadLoginShellEnv, loginShellEnv, parseEnvOutput, resetLoginShellEnv } from '../../../src/main/providers/login-shell-env'
import { ProviderError, type ModelRequest } from '../../../src/main/providers/types'
import { eventually, tempDir } from '../helpers'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nXQAAAAASUVORK5CYII='

const FIX = join(__dirname, '../../fixtures/providers')
const req = (over: Partial<ModelRequest> = {}): ModelRequest => ({
  traceId: 'tr_1',
  taskType: 'chat_primary',
  model: 'claude-opus-4-6',
  systemPrompt: 'Be brief.',
  messages: [{ role: 'user', content: 'Hi' }],
  ...over
})

describe('CLI providers', () => {
  let dir: string
  let cleanup: () => Promise<void>
  let capture: string
  let mode = 'ok'
  beforeEach(async () => {
    ;({ dir, cleanup } = await tempDir())
    capture = join(dir, 'capture.json')
    mode = 'ok'
  })
  afterEach(() => cleanup())

  let t = 0
  const clock = { now: () => (t += 10) }
  const provider = (script: string) =>
    createCliProvider({ id: 'cli', command: join(FIX, script), clock, env: async () => ({ ...process.env, FAKE_CAPTURE: capture, FAKE_MODE: mode }) })

  it('[R-PROV-19] a CLI that prints nothing, or never finishes, is stopped after its time and the call fails so it can be retried', async () => {
    mode = 'hang'
    const quiet = createCliProvider({ id: 'cli', command: join(FIX, 'fake-claude.mjs'), clock, firstOutputMs: 150, totalMs: 0, env: async () => ({ ...process.env, FAKE_CAPTURE: capture, FAKE_MODE: mode }) })
    await expect(quiet.invoke(req())).rejects.toMatchObject({ retryable: true, message: expect.stringContaining('no output within') })
    mode = 'stubborn'
    const stubborn = createCliProvider({ id: 'cli', command: join(FIX, 'fake-claude.mjs'), clock, firstOutputMs: 0, totalMs: 150, env: async () => ({ ...process.env, FAKE_CAPTURE: capture, FAKE_MODE: mode }) })
    await expect(stubborn.invoke(req())).rejects.toMatchObject({ retryable: true, message: expect.stringContaining('no complete answer within') })
    // A normal call finishes well inside generous limits and leaves nothing running.
    mode = 'ok'
    const fine = createCliProvider({ id: 'cli', command: join(FIX, 'fake-claude.mjs'), clock, firstOutputMs: 5000, totalMs: 5000, env: async () => ({ ...process.env, FAKE_CAPTURE: capture, FAKE_MODE: mode }) })
    expect((await fine.invoke(req())).text).toBe('Hello')
  })

  it('[R-PROV-08] streams Claude text deltas and reads usage from the result line', async () => {
    const chunks: string[] = []
    const result = await provider('fake-claude.mjs').invoke(req(), (d) => chunks.push(d))
    expect(chunks).toEqual(['Hel', 'lo'])
    expect(result.text).toBe('Hello')
    expect(result.usage).toMatchObject({ inputTokens: 240, outputTokens: 2, cacheReadTokens: 100, cacheCreationTokens: 20 })
    expect(result.usage.ttftMs).toBeGreaterThan(0)
    expect(result.usage.durationMs).toBeGreaterThan(result.usage.ttftMs)
    const { argv, stdin } = JSON.parse(await readFile(capture, 'utf-8'))
    expect(argv).toEqual([
      '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence',
      '--model', 'claude-opus-4-6', '--system-prompt', 'Be brief.'
    ])
    expect(stdin).toBe('User: Hi')
  })

  it('[R-PROV-08] multi-turn messages become a labelled transcript', async () => {
    expect(
      renderTranscript([
        { role: 'user', content: 'Q1' },
        { role: 'assistant', content: 'A1' },
        { role: 'user', content: [{ type: 'text', text: 'Q2' }] }
      ])
    ).toBe('User: Q1\n\nAssistant: A1\n\nUser: Q2')
    const turn1 = renderTranscript([{ role: 'user', content: 'Q1' }])
    expect(turn1).toBe('User: Q1')
    expect(renderTranscript([{ role: 'user', content: 'Q1' }, { role: 'assistant', content: 'A1' }, { role: 'user', content: 'Q2' }]).startsWith(turn1)).toBe(true)
  })

  it('[R-PROV-15] Claude gets images as base64 blocks of one stream-json user line, in order, without temporary files; text-only requests keep the plain channel', async () => {
    const withImage = req({
      systemPrompt: 'Read the page.',
      messages: [
        { role: 'user', content: 'Earlier question' },
        { role: 'assistant', content: 'Earlier answer' },
        { role: 'user', content: [{ type: 'text', text: 'What is on page 1?' }, { type: 'image', mediaType: 'image/jpeg', dataBase64: PNG }, { type: 'image', mediaType: 'image/png', dataBase64: PNG }] }
      ]
    })
    expect((await provider('fake-claude.mjs').invoke(withImage)).text).toBe('Hello')
    const { argv, stdin } = JSON.parse(await readFile(capture, 'utf-8'))
    expect(argv.slice(0, 3)).toEqual(['-p', '--input-format', 'stream-json'])
    expect(argv).not.toContain('--image')
    const lines = (stdin as string).trimEnd().split('\n')
    expect(lines).toHaveLength(1)
    const message = JSON.parse(lines[0]!)
    expect(message).toMatchObject({ type: 'user', message: { role: 'user' } })
    expect(message.message.content).toEqual([
      { type: 'text', text: 'User: Earlier question' },
      { type: 'text', text: 'Assistant: Earlier answer' },
      { type: 'text', text: 'User: What is on page 1?' },
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: PNG } },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }
    ])
    await provider('fake-claude.mjs').invoke(req())
    const plain = JSON.parse(await readFile(capture, 'utf-8'))
    expect(plain.argv).not.toContain('--input-format')
    expect(plain.stdin).toBe('User: Hi')
  })

  it('[R-PROV-15] Claude drops empty text blocks and accepts base64 broken over lines, but not padding in the middle', async () => {
    const wrapped = `${PNG.slice(0, 8)}\n${PNG.slice(8)}`
    const ok = req({ messages: [{ role: 'user', content: [{ type: 'text', text: '' }, { type: 'image', mediaType: 'image/png', dataBase64: wrapped }] }] })
    await provider('fake-claude.mjs').invoke(ok)
    const sent = JSON.parse(JSON.parse(await readFile(capture, 'utf-8')).stdin as string)
    expect(sent.message.content).toEqual([{ type: 'text', text: 'User:' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }])
    const bad = req({ messages: [{ role: 'user', content: [{ type: 'image', mediaType: 'image/png', dataBase64: 'AAAA=AAA' }] }] })
    await expect(provider('fake-claude.mjs').invoke(bad)).rejects.toMatchObject({ message: expect.stringContaining('not valid base64') })
  })

  it('[R-PROV-15] a Claude image of another type or with broken base64 is refused before a process starts, without a retry', async () => {
    const bad = (mediaType: string, dataBase64: string) => req({ messages: [{ role: 'user', content: [{ type: 'image', mediaType, dataBase64 }] }] })
    await expect(provider('fake-claude.mjs').invoke(bad('image/tiff', PNG))).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('only PNG, JPEG, WebP and GIF') })
    await expect(provider('fake-claude.mjs').invoke(bad('image/png', ''))).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('not valid base64') })
    await expect(readFile(capture, 'utf-8')).rejects.toThrow()
  })

  it('[R-PROV-08] an error result or non-zero exit fails as retryable', async () => {
    mode = 'error-result'
    await expect(provider('fake-claude.mjs').invoke(req())).rejects.toEqual(new ProviderError('model overloaded', true))
    mode = 'exit1'
    await expect(provider('fake-claude.mjs').invoke(req())).rejects.toMatchObject({ retryable: true, message: expect.stringMatching(/exited with code 1: boom/) })
  })

  it('[R-PROV-08] aborting kills the process and fails as non-retryable', async () => {
    mode = 'hang'
    const ctrl = new AbortController()
    const p = provider('fake-claude.mjs').invoke(req({ signal: ctrl.signal }))
    setTimeout(() => ctrl.abort(), 200)
    await expect(p).rejects.toEqual(new ProviderError('Request aborted', false))
  })

  it('[R-PROV-08] an already-cancelled request never starts a process, and a cancel settles at once even when the process ignores SIGTERM', async () => {
    const done = new AbortController()
    done.abort()
    await expect(provider('fake-claude.mjs').invoke(req({ signal: done.signal }))).rejects.toEqual(new ProviderError('Request aborted', false))
    await expect(readFile(capture, 'utf-8')).rejects.toThrow()
    mode = 'stubborn'
    const ctrl = new AbortController()
    const started = Date.now()
    const p = provider('fake-claude.mjs').invoke(req({ signal: ctrl.signal }))
    setTimeout(() => ctrl.abort(), 200)
    await expect(p).rejects.toEqual(new ProviderError('Request aborted', false))
    // The caller hears of the cancel at once; the process is stopped in the background (SIGTERM, then the SIGKILL fallback).
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('[R-PROV-08] a very long system prompt goes through a private file, a short one stays on the command line', async () => {
    const long = 'x'.repeat(40_000)
    await provider('fake-claude.mjs').invoke(req({ systemPrompt: long }))
    const sent = JSON.parse(await readFile(capture, 'utf-8'))
    expect(sent.argv).not.toContain('--system-prompt')
    expect(sent.argv).toContain('--system-prompt-file')
    expect(sent.systemFile).toBe(long)
    await provider('fake-claude.mjs').invoke(req())
    expect(JSON.parse(await readFile(capture, 'utf-8')).argv).toContain('--system-prompt')
  })

  it('[R-PROV-09] parses Codex agent messages and usage; dialect follows the command name', async () => {
    expect(cliDialect('/opt/homebrew/bin/codex')).toBe('codex')
    expect(cliDialect('claude')).toBe('claude')
    const chunks: string[] = []
    const result = await provider('fake-codex.mjs').invoke(req({ model: 'gpt-5-codex' }), (d) => chunks.push(d))
    expect(result.text).toBe('First.\n\nSecond.')
    expect(chunks).toEqual(['First.', '\n\nSecond.'])
    expect(result.usage).toMatchObject({ inputTokens: 50, outputTokens: 7, cacheReadTokens: 30, cacheCreationTokens: 0 })
    const { argv, stdin } = JSON.parse(await readFile(capture, 'utf-8'))
    expect(argv).toEqual(['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '-m', 'gpt-5-codex', '-'])
    expect(stdin).toBe('<system>\nBe brief.\n</system>\n\nUser: Hi')
    expect(result.timings).toMatchObject({ spawnMs: expect.any(Number), handshakeMs: expect.any(Number), completeMs: expect.any(Number) })
  })

  it('[R-PROV-09] item.updated streams only the new suffix before the completed message', async () => {
    mode = 'updated'
    const chunks: string[] = []
    const result = await provider('fake-codex.mjs').invoke(req(), (d) => chunks.push(d))
    expect(result.text).toBe('First.\n\nSecond.')
    expect(chunks).toEqual(['First.', '\n\nSecond', '.'])
  })

  it('[R-PROV-09] turn.failed fails the call', async () => {
    mode = 'fail'
    await expect(provider('fake-codex.mjs').invoke(req())).rejects.toEqual(new ProviderError('rate limited', true))
  })

  it('[R-PROV-15] Codex receives ordered user-only PNG copies and they are removed afterwards', async () => {
    const result = await provider('fake-codex.mjs').invoke(
      req({
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Pages 1, 2.' },
              { type: 'image', mediaType: 'image/png', dataBase64: PNG },
              { type: 'image', mediaType: 'image/png', dataBase64: PNG }
            ]
          }
        ]
      })
    )
    expect(result.text).toBe('First.\n\nSecond.')
    const saved = JSON.parse(await readFile(capture, 'utf-8'))
    expect(saved.argv).toEqual([
      'exec', '--json', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '-m', 'claude-opus-4-6',
      '--image', saved.images[0].path, '--image', saved.images[1].path, '-'
    ])
    expect(saved.images.map((i: { path: string }) => i.path.split('/').pop())).toEqual(['image-1.png', 'image-2.png'])
    expect(saved.images.map((i: { mode: number; dirMode: number }) => [i.mode, i.dirMode])).toEqual([[0o600, 0o700], [0o600, 0o700]])
    expect(saved.images.map((i: { sha256: string }) => i.sha256)).toEqual([
      createHash('sha256').update(Buffer.from(PNG, 'base64')).digest('hex'),
      createHash('sha256').update(Buffer.from(PNG, 'base64')).digest('hex')
    ])
    expect(saved.stdin).toBe('<system>\nBe brief.\n</system>\n\nUser: Pages 1, 2.')
    await eventually(async () => {
      for (const image of saved.images) {
        await expect(access(image.path)).rejects.toThrow()
        await expect(access(dirname(image.path))).rejects.toThrow()
      }
    })
  })

  it('[R-PROV-15] rejects non-PNG and malformed image blocks before spawning', async () => {
    const jpeg = req({ messages: [{ role: 'user', content: [{ type: 'image', mediaType: 'image/jpeg', dataBase64: PNG }] }] })
    await expect(provider('fake-codex.mjs').invoke(jpeg)).rejects.toEqual(new ProviderError('Codex image 1 is image/jpeg; only image/png is accepted', false))
    const bad = req({ messages: [{ role: 'user', content: [{ type: 'image', mediaType: 'image/png', dataBase64: Buffer.from('not a png').toString('base64') }] }] })
    await expect(provider('fake-codex.mjs').invoke(bad)).rejects.toEqual(new ProviderError('Codex image 1 is not a valid PNG', false))
  })

  it('[R-PROV-15] an image-incapable model fails clearly and is not retried', async () => {
    mode = 'image-unsupported'
    const withImage = req({ messages: [{ role: 'user', content: [{ type: 'image', mediaType: 'image/png', dataBase64: PNG }] }] })
    await expect(provider('fake-codex.mjs').invoke(withImage)).rejects.toMatchObject({
      message: 'the selected model does not support image input',
      retryable: false
    })
  })

  it('[R-PROV-16] resolves at turn.completed without waiting for a lingering process', async () => {
    mode = 'late-exit'
    const started = Date.now()
    const result = await provider('fake-codex.mjs').invoke(req())
    expect(Date.now() - started).toBeLessThan(1000)
    expect(result.text).toBe('First.\n\nSecond.')
    const saved = JSON.parse(await readFile(capture, 'utf-8'))
    await eventually(() => {
      expect(() => process.kill(saved.pid, 0)).toThrow()
    })
  })

  it('[R-PROV-07] CLI health check runs --version', async () => {
    expect(await provider('fake-claude.mjs').healthCheck()).toEqual({ ok: true, detail: '2.1.332 (Claude Code)' })
    const missing = createCliProvider({ id: 'x', command: 'definitely-not-a-command-xyz', env: async () => process.env })
    expect(await missing.healthCheck()).toEqual({
      ok: false,
      detail: 'Command "definitely-not-a-command-xyz" not found on PATH',
      problem: { kind: 'command_not_found', command: 'definitely-not-a-command-xyz' }
    })
  })
})

describe('login shell environment', () => {
  it('[R-PROV-10] reads the env between markers, ignoring rc-file noise', async () => {
    const env = await loadLoginShellEnv({ shell: join(FIX, 'fake-shell.sh'), base: { PATH: '/usr/bin:/bin', KEEP: 'base' } })
    expect(env['PATH']).toMatch(/^\/opt\/fake\/bin:/)
    expect(env['FAKE_LOGIN_VAR']).toBe('from-login-shell')
    expect(env['KEEP']).toBe('base')
    expect(parseEnvOutput('noise __SINTER_ENV_BEGIN__A=1\0B=x=y\0__SINTER_ENV_END__ tail')).toEqual({ A: '1', B: 'x=y' })
    expect(parseEnvOutput('no markers')).toBeNull()
  })

  it('[R-PROV-10] csh and tcsh get -ic, other shells -ilc; a re-check can drop the cached environment', async () => {
    const { dir, cleanup } = await tempDir()
    try {
      const flags: Record<string, string> = {}
      for (const name of ['tcsh', 'csh', 'zsh']) {
        const shell = join(dir, name)
        await writeFile(shell, '#!/bin/sh\nFAKE_FLAGS="$1" sh -c "$2"\n', { mode: 0o755 })
        flags[name] = (await loadLoginShellEnv({ shell, base: { PATH: '/usr/bin:/bin' } }))['FAKE_FLAGS'] as string
      }
      expect(flags).toEqual({ tcsh: '-ic', csh: '-ic', zsh: '-ilc' })
    } finally {
      await cleanup()
    }
    const saved = process.env['SHELL']
    process.env['SHELL'] = join(FIX, 'fake-shell.sh')
    try {
      resetLoginShellEnv()
      const first = loginShellEnv()
      expect(loginShellEnv()).toBe(first)
      resetLoginShellEnv()
      expect(loginShellEnv()).not.toBe(first)
      expect((await loginShellEnv())['FAKE_LOGIN_VAR']).toBe('from-login-shell')
    } finally {
      process.env['SHELL'] = saved
      resetLoginShellEnv()
    }
  })

  it('[R-PROV-10] falls back to the process env when the shell fails or times out', async () => {
    const base = { PATH: '/usr/bin', ONLY: 'base' }
    expect(await loadLoginShellEnv({ shell: '/nonexistent/shell', base })).toEqual(base)
    expect(await loadLoginShellEnv({ shell: join(FIX, 'fake-shell.sh'), base, timeoutMs: 1 })).toEqual(base)
  })
})
