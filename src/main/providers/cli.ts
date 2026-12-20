import { execFile, spawn } from 'node:child_process'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { cliDialect, type CliDialect } from '../../shared/cli-dialect'
import { schemaInstruction } from '../learning/structured'
import { hasImages, ProviderError, systemClock, textOf, type Clock, type ModelProvider, type ModelRequest, type ModelResult, type ModelTimings } from './types'

export const IMAGE_TEMP_PREFIX = 'sinter-images-'
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export interface CliProviderOptions {
  id: string
  command: string
  env: () => Promise<NodeJS.ProcessEnv>
  clock?: Clock
  /** R-PROV-19: how long to wait for the first text, and for the whole call, before the process is stopped. */
  firstOutputMs?: number
  totalMs?: number
}

/** R-PROV-08: messages as a labelled transcript ending with the last user turn; turn N is always a prefix of turn N+1. */
export function renderTranscript(messages: ModelRequest['messages']): string {
  return messages.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${textOf(m.content)}`).join('\n\n')
}

/** R-PROV-13: CLIs have no native JSON-schema option, so the schema goes into the system prompt. */
export function effectiveSystemPrompt(req: ModelRequest): string {
  return req.jsonSchema ? `${req.systemPrompt}${schemaInstruction(req.jsonSchema)}` : req.systemPrompt
}

/** R-PROV-08: above this size the system prompt goes through a private file instead of the argument list (ARG_MAX, `ps`). */
export const MAX_ARG_SYSTEM_CHARS = 32_000

export function cliArgs(dialect: CliDialect, req: ModelRequest, imagePaths: string[] = [], systemFile?: string): string[] {
  if (dialect === 'codex')
    return [
      'exec',
      '--json',
      '--ephemeral',
      '--skip-git-repo-check',
      '--sandbox',
      'read-only',
      '-m',
      req.model,
      ...imagePaths.flatMap((path) => ['--image', path]),
      '-'
    ]
  return [
    '-p',
    // R-PROV-15: images reach Claude as base64 blocks of one JSON line on stdin, so the input format is stream-json too.
    ...(hasImages(req.messages) ? ['--input-format', 'stream-json'] : []),
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--no-session-persistence',
    '--model', req.model,
    ...(systemFile ? ['--system-prompt-file', systemFile] : ['--system-prompt', effectiveSystemPrompt(req)])
  ]
}

function cliStdin(dialect: CliDialect, req: ModelRequest, imageCount = 0): string {
  const transcript = renderTranscript(req.messages)
  const system = effectiveSystemPrompt(req)
  if (dialect === 'codex') {
    const prompt = transcript || (imageCount ? `Analyze the ${imageCount} attached image(s).` : '')
    return system ? `<system>\n${system}\n</system>\n\n${prompt}` : prompt
  }
  return hasImages(req.messages) ? claudeImageMessage(req) : transcript
}

/** Base64 as MIME writes it: line breaks and spaces may sit between groups, padding only at the very end. */
function validBase64(data: string): boolean {
  return /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data.replace(/\s+/g, ''))
}

const CLAUDE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/** R-PROV-15: the whole request as one `user` line of Claude's stream-json input: the labelled transcript and the images, in the order they came. */
export function claudeImageMessage(req: ModelRequest): string {
  const content: ({ type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } })[] = []
  let n = 0
  for (const m of req.messages) {
    const label = m.role === 'user' ? 'User' : 'Assistant'
    const blocks = typeof m.content === 'string' ? [{ type: 'text' as const, text: m.content }] : m.content
    let labelled = false
    for (const b of blocks) {
      if (b.type === 'text') {
        if (!b.text) continue
        content.push({ type: 'text', text: labelled ? b.text : `${label}: ${b.text}` })
        labelled = true
        continue
      }
      n++
      if (!CLAUDE_IMAGE_TYPES.includes(b.mediaType)) throw new ProviderError(`Claude image ${n} is ${b.mediaType}; only PNG, JPEG, WebP and GIF are accepted`, false)
      if (!b.dataBase64 || !validBase64(b.dataBase64)) throw new ProviderError(`Claude image ${n} is not valid base64`, false)
      if (!labelled) {
        content.push({ type: 'text', text: `${label}:` })
        labelled = true
      }
      content.push({ type: 'image', source: { type: 'base64', media_type: b.mediaType, data: b.dataBase64.replace(/\s+/g, '') } })
    }
  }
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`
}

export interface ParseState {
  text: string
  sawDelta: boolean
  error: string | null
  usage: { input: number; output: number; cacheRead: number; cacheCreation: number }
  /** R-PROV-16: a protocol handshake was observed. */
  handshake: boolean
  /** R-PROV-16: the terminal protocol event was observed, so the response is complete. */
  terminal: boolean
  /** Codex item currently streaming, if the build emits item.updated. */
  agentItemId: string | null
  agentItemText: string
}

/** The subset of CLI stream-json fields Sinter reads. */
interface CliLine {
  type?: string
  subtype?: string
  is_error?: boolean
  result?: unknown
  usage?: Partial<Record<'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens' | 'cached_input_tokens', number>>
  event?: { type?: string; delta?: { type?: string; text?: string } }
  item?: { id?: string; type?: string; text?: string }
  error?: { message?: string }
  message?: string
}

/** R-PROV-08 / R-PROV-09: fold one JSON line into the parse state; returns a text delta, if any. */
export function parseCliLine(dialect: CliDialect, line: string, state: ParseState): string | null {
  let msg: CliLine
  try {
    msg = JSON.parse(line)
  } catch {
    return null
  }
  if (dialect === 'claude') {
    if (msg.type === 'system') state.handshake = true
    if (msg.type === 'stream_event' && msg.event?.type === 'content_block_delta' && msg.event.delta?.type === 'text_delta') {
      const delta = String(msg.event.delta.text ?? '')
      state.text += delta
      state.sawDelta = true
      return delta
    }
    if (msg.type === 'result') {
      state.terminal = true
      if (msg.is_error || msg.subtype !== 'success') state.error = String(msg.result ?? msg.subtype ?? 'CLI reported an error')
      else if (typeof msg.result === 'string') state.text = msg.result
      const u = msg.usage ?? {}
      state.usage = {
        // R-PROV-14: inputTokens includes cached prompt tokens.
        input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
        output: u.output_tokens ?? 0,
        cacheRead: u.cache_read_input_tokens ?? 0,
        cacheCreation: u.cache_creation_input_tokens ?? 0
      }
    }
    return null
  }
  if (msg.type === 'thread.started' || msg.type === 'turn.started') state.handshake = true
  // R-PROV-09: exec --json emits agent text only when complete; newer builds may also update an item.
  if ((msg.type === 'item.completed' || msg.type === 'item.updated' || msg.type === 'item.started') && msg.item?.type === 'agent_message') {
    const piece = String(msg.item.text ?? '')
    const finish = () => {
      if (msg.type !== 'item.completed') return
      state.agentItemId = null
      state.agentItemText = ''
    }
    if (!piece) return finish(), null
    const id = msg.item.id ?? null
    let delta: string | null = null
    if (id && id === state.agentItemId) {
      if (piece.startsWith(state.agentItemText)) delta = piece.slice(state.agentItemText.length)
      else if (!state.agentItemText.endsWith(piece)) {
        // A revision that is not an extension: the item's text is replaced, and only what comes after the common start is new.
        let same = 0
        while (same < piece.length && same < state.agentItemText.length && piece[same] === state.agentItemText[same]) same++
        state.text = state.text.slice(0, state.text.length - state.agentItemText.length) + piece
        state.agentItemText = piece
        finish()
        const rest = piece.slice(same)
        if (rest) state.sawDelta = true
        return rest || null
      }
      state.agentItemText = piece
    } else {
      delta = state.text ? `\n\n${piece}` : piece
      state.agentItemId = id
      state.agentItemText = piece
    }
    finish()
    if (!delta) return null
    state.text += delta
    state.sawDelta = true
    return delta
  }
  if (msg.type === 'turn.completed') {
    state.terminal = true
    const u = msg.usage ?? {}
    state.usage = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cached_input_tokens ?? 0, cacheCreation: 0 }
  }
  if (msg.type === 'turn.failed' || msg.type === 'error') {
    state.terminal = true
    state.error = String(msg.error?.message ?? msg.message ?? 'CLI reported an error')
  }
  return null
}

/** R-PROV-15: only PNG blocks can be handed to Codex. */
function imageBlocks(req: ModelRequest): { mediaType: string; dataBase64: string }[] {
  const blocks: { mediaType: string; dataBase64: string }[] = []
  for (const message of req.messages) {
    if (typeof message.content === 'string') continue
    for (const block of message.content) if (block.type === 'image') blocks.push(block)
  }
  return blocks
}

function pngBuffer(block: { mediaType: string; dataBase64: string }, index: number): Buffer {
  if (block.mediaType !== 'image/png') throw new ProviderError(`Codex image ${index + 1} is ${block.mediaType}; only image/png is accepted`, false)
  const bytes = Buffer.from(block.dataBase64, 'base64')
  if (bytes.length < PNG_SIGNATURE.length || !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE))
    throw new ProviderError(`Codex image ${index + 1} is not a valid PNG`, false)
  return bytes
}

interface PreparedImages {
  paths: string[]
  systemFile?: string
  cleanup: () => Promise<void>
}

/** R-PROV-15: materialize PNG blocks as user-only temporary files, preserving block order. */
async function prepareImages(req: ModelRequest, dialect: CliDialect): Promise<PreparedImages> {
  const blocks = dialect === 'codex' ? imageBlocks(req) : []
  const longSystem = dialect === 'claude' && effectiveSystemPrompt(req).length > MAX_ARG_SYSTEM_CHARS
  if (!blocks.length && !longSystem) return { paths: [], cleanup: async () => {} }
  const dir = await mkdtemp(join(tmpdir(), IMAGE_TEMP_PREFIX))
  try {
    await chmod(dir, 0o700)
    const paths: string[] = []
    let systemFile: string | undefined
    if (longSystem) {
      systemFile = join(dir, 'system-prompt.txt')
      await writeFile(systemFile, effectiveSystemPrompt(req), { mode: 0o600 })
    }
    for (const [i, block] of blocks.entries()) {
      const path = join(dir, `image-${i + 1}.png`)
      await writeFile(path, pngBuffer(block, i), { mode: 0o600 })
      await chmod(path, 0o600)
      paths.push(path)
    }
    return { paths, ...(systemFile ? { systemFile } : {}), cleanup: () => rm(dir, { recursive: true, force: true }) }
  } catch (e) {
    await rm(dir, { recursive: true, force: true })
    throw e
  }
}

function isUnsupportedImage(message: string): boolean {
  return /image|vision|multimodal/i.test(message) && /not support|unsupported|unable to|invalid|does not accept/i.test(message)
}

/** R-PROV-19: defaults for how long a CLI call may stay silent, and how long it may take in all. */
export const DEFAULT_FIRST_OUTPUT_MS = 90_000
export const DEFAULT_TOTAL_MS = 600_000
/** One output line of the command may not be longer than this. */
const MAX_LINE_CHARS = 8 * 1024 * 1024

export function createCliProvider(opts: CliProviderOptions): ModelProvider {
  const dialect = cliDialect(opts.command)
  const clock: Clock = opts.clock ?? systemClock

  return {
    id: opts.id,
    type: 'cli',

    async healthCheck() {
      const env = await opts.env()
      return new Promise((resolve) => {
        execFile(opts.command, ['--version'], { env, timeout: 10_000, encoding: 'utf8' }, (error, stdout) => {
          if (error) {
            const code = (error as NodeJS.ErrnoException).code
            if (code === 'ENOENT') resolve({ ok: false, detail: `Command "${opts.command}" not found on PATH`, problem: { kind: 'command_not_found', command: opts.command } })
            else {
              const detail = `"${opts.command} --version" failed: ${error.message.split('\n')[0]}`
              resolve({ ok: false, detail, problem: { kind: 'other', message: detail } })
            }
          } else {
            resolve({ ok: true, detail: stdout.trim().split('\n')[0] ?? '' })
          }
        })
      })
    },

    async invoke(req, onChunk) {
      // R-PROV-15: a malformed image is refused before any process starts; the message is built once and written as it is.
      let stdin = dialect === 'claude' ? cliStdin(dialect, req) : ''
      if (req.signal?.aborted) throw new ProviderError('Request aborted', false)
      const prepared = await prepareImages(req, dialect)
      if (dialect === 'codex') stdin = cliStdin(dialect, req, prepared.paths.length)
      let env
      try {
        env = await opts.env()
      } catch (e) {
        await prepared.cleanup()
        throw e
      }
      // Cancelled while the environment was being read: no process is started, and the images are removed.
      if (req.signal?.aborted) {
        await prepared.cleanup()
        throw new ProviderError('Request aborted', false)
      }
      const started = clock.now()
      let ttft = 0
      const timings: ModelTimings = { spawnMs: null, handshakeMs: null, firstTextMs: null, completeMs: null, exitMs: null }
      const state: ParseState = {
        text: '',
        sawDelta: false,
        error: null,
        usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 },
        handshake: false,
        terminal: false,
        agentItemId: null,
        agentItemText: ''
      }

      return new Promise<ModelResult>((resolve, reject) => {
        let child: ReturnType<typeof spawn>
        try {
          child = spawn(opts.command, cliArgs(dialect, req, prepared.paths, prepared.systemFile), { env, stdio: ['pipe', 'pipe', 'pipe'] })
        } catch (e) {
          void prepared.cleanup()
          reject(e)
          return
        }
        let buffer = ''
        let stderr = ''
        let settled = false
        let killTimer: NodeJS.Timeout | null = null
        // R-PROV-19: a process that goes quiet is stopped, and the call fails (retryably) instead of hanging for ever.
        let firstTimer: NodeJS.Timeout | null = null
        let totalTimer: NodeJS.Timeout | null = null
        const timeoutError = (what: string, ms: number) =>
          new ProviderError(`${basename(opts.command)} gave no ${what} within ${Math.round(ms / 1000)} s and was stopped`, true, undefined, { kind: 'other', message: `${basename(opts.command)} timed out` })
        const stopTimers = () => {
          if (firstTimer) clearTimeout(firstTimer)
          if (totalTimer) clearTimeout(totalTimer)
          firstTimer = totalTimer = null
        }

        let closed = false
        const cleanup = () => {
          closed = true
          stopTimers()
          if (killTimer) clearTimeout(killTimer)
          killTimer = null
          void prepared.cleanup()
        }
        // One kill timer at most, and none once the process is gone: settle and abort cannot overwrite (and so leak) each other's.
        const scheduleKill = () => {
          if (killTimer || closed) return
          killTimer = setTimeout(() => child.kill('SIGKILL'), 1000)
          killTimer.unref()
        }
        const result = (): ModelResult => ({
          text: state.text,
          usage: {
            ttftMs: ttft,
            durationMs: clock.now() - started,
            inputTokens: state.usage.input,
            outputTokens: state.usage.output,
            cacheReadTokens: state.usage.cacheRead,
            cacheCreationTokens: state.usage.cacheCreation
          },
          timings
        })
        const settle = (outcome: { result: ModelResult } | { error: Error }) => {
          if (settled) return
          settled = true
          stopTimers()
          req.signal?.removeEventListener('abort', onAbort)
          if ('error' in outcome) reject(outcome.error)
          else resolve(outcome.result)
          // R-PROV-16: the terminal event means the response is complete; do not wait for a slow process exit.
          if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGTERM')
            scheduleKill()
          }
        }
        const terminal = () => {
          if (state.error) {
            const retryable = !isUnsupportedImage(state.error)
            settle({ error: new ProviderError(state.error, retryable) })
          } else {
            settle({ result: result() })
          }
        }
        // The caller hears of the cancel at once; settle then stops the process (SIGTERM, and a second later SIGKILL).
        const onAbort = () => settle({ error: new ProviderError('Request aborted', false) })
        req.signal?.addEventListener('abort', onAbort, { once: true })

        const handleLine = (line: string) => {
          if (!line.trim() || settled) return
          const wasHandshake = state.handshake
          const wasTerminal = state.terminal
          const delta = parseCliLine(dialect, line, state)
          if (!wasHandshake && state.handshake) timings.handshakeMs = clock.now() - started
          if (delta) {
            if (!ttft) {
              ttft = clock.now() - started
              timings.firstTextMs = ttft
              if (firstTimer) clearTimeout(firstTimer)
              firstTimer = null
            }
            onChunk?.(delta)
          }
          if (!wasTerminal && state.terminal) {
            timings.completeMs = clock.now() - started
            terminal()
          }
        }
        child.on('spawn', () => {
          timings.spawnMs = clock.now() - started
        })
        const firstMs = opts.firstOutputMs ?? DEFAULT_FIRST_OUTPUT_MS
        const totalMs = opts.totalMs ?? DEFAULT_TOTAL_MS
        if (firstMs > 0) firstTimer = setTimeout(() => settle({ error: timeoutError('output', firstMs) }), firstMs)
        if (totalMs > 0) totalTimer = setTimeout(() => settle({ error: timeoutError('complete answer', totalMs) }), totalMs)
        firstTimer?.unref()
        totalTimer?.unref()
        child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
          buffer += chunk
          // A process that never ends its line cannot make the buffer grow without limit.
          if (buffer.length > MAX_LINE_CHARS && !buffer.includes('\n')) return settle({ error: new ProviderError(`${basename(opts.command)} sent an output line that is too long`, false) })
          let nl: number
          while ((nl = buffer.indexOf('\n')) >= 0) {
            handleLine(buffer.slice(0, nl))
            buffer = buffer.slice(nl + 1)
          }
        })
        child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
          stderr = (stderr + chunk).slice(-2000)
        })
        child.on('error', (e: NodeJS.ErrnoException) => {
          timings.exitMs = clock.now() - started
          cleanup()
          settle({ error: new ProviderError(e.code === 'ENOENT' ? `Command "${opts.command}" not found on PATH` : e.message, false) })
        })
        child.on('close', (code) => {
          timings.exitMs = clock.now() - started
          cleanup()
          if (settled) return
          handleLine(buffer)
          if (settled) return
          req.signal?.removeEventListener('abort', onAbort)
          if (req.signal?.aborted) return settle({ error: new ProviderError('Request aborted', false) })
          if (state.error) return settle({ error: new ProviderError(state.error, !isUnsupportedImage(state.error)) })
          if (code !== 0) {
            const detail = stderr.trim().split('\n').pop() ?? ''
            const capability = isUnsupportedImage(detail)
            const message = capability ? detail : `${basename(opts.command)} exited with code ${code}: ${detail}`
            return settle({ error: new ProviderError(message, !capability) })
          }
          if (!state.text && !state.terminal) return settle({ error: new ProviderError(`${basename(opts.command)} produced no terminal event`, true) })
          settle({ result: result() })
        })
        child.stdin!.on('error', () => {
          // The child may close stdin early (abort or immediate failure); the close/error handlers report it.
        })
        child.stdin!.end(stdin)
      })
    }
  }
}
