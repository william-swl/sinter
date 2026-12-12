import { execFile, spawn } from 'node:child_process'
import { basename } from 'node:path'
import { schemaInstruction } from '../learning/structured'
import { hasImages, ProviderError, systemClock, textOf, type Clock, type ModelProvider, type ModelRequest, type ModelResult } from './types'

export type CliDialect = 'claude' | 'codex'

export interface CliProviderOptions {
  id: string
  command: string
  env: () => Promise<NodeJS.ProcessEnv>
  clock?: Clock
}

/** R-PROV-09: the dialect follows the command's file name. */
export function cliDialect(command: string): CliDialect {
  return basename(command).toLowerCase().includes('codex') ? 'codex' : 'claude'
}

/** R-PROV-08: multi-turn messages as a labelled transcript ending with the last user turn. */
export function renderTranscript(messages: ModelRequest['messages']): string {
  if (messages.length === 1 && messages[0]!.role === 'user') return textOf(messages[0]!.content)
  return messages.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${textOf(m.content)}`).join('\n\n')
}

/** R-PROV-13: CLIs have no native JSON-schema option, so the schema goes into the system prompt. */
export function effectiveSystemPrompt(req: ModelRequest): string {
  return req.jsonSchema ? `${req.systemPrompt}${schemaInstruction(req.jsonSchema)}` : req.systemPrompt
}

export function cliArgs(dialect: CliDialect, req: ModelRequest): string[] {
  if (dialect === 'codex') return ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only', '-m', req.model, '-']
  return [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--no-session-persistence',
    '--model', req.model,
    '--system-prompt', effectiveSystemPrompt(req)
  ]
}

function cliStdin(dialect: CliDialect, req: ModelRequest): string {
  const transcript = renderTranscript(req.messages)
  const system = effectiveSystemPrompt(req)
  return dialect === 'codex' && system ? `<system>\n${system}\n</system>\n\n${transcript}` : transcript
}

interface ParseState {
  text: string
  sawDelta: boolean
  error: string | null
  usage: { input: number; output: number; cacheRead: number; cacheCreation: number }
}

/** The subset of CLI stream-json fields Sinter reads. */
interface CliLine {
  type?: string
  subtype?: string
  is_error?: boolean
  result?: unknown
  usage?: Partial<Record<'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens' | 'cached_input_tokens', number>>
  event?: { type?: string; delta?: { type?: string; text?: string } }
  item?: { type?: string; text?: string }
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
    if (msg.type === 'stream_event' && msg.event?.type === 'content_block_delta' && msg.event.delta?.type === 'text_delta') {
      const delta = String(msg.event.delta.text ?? '')
      state.text += delta
      state.sawDelta = true
      return delta
    }
    if (msg.type === 'result') {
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
  if (msg.type === 'item.completed' && msg.item?.type === 'agent_message') {
    const piece = String(msg.item.text ?? '')
    const delta = state.text ? `\n\n${piece}` : piece
    state.text += delta
    return delta
  }
  if (msg.type === 'turn.completed') {
    const u = msg.usage ?? {}
    state.usage = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cached_input_tokens ?? 0, cacheCreation: 0 }
  }
  if (msg.type === 'turn.failed' || msg.type === 'error') {
    state.error = String(msg.error?.message ?? msg.message ?? 'CLI reported an error')
  }
  return null
}

export function createCliProvider(opts: CliProviderOptions): ModelProvider {
  const dialect = cliDialect(opts.command)
  const clock = opts.clock ?? systemClock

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
      if (hasImages(req.messages)) throw new ProviderError('CLI providers do not accept image input', false)
      const env = await opts.env()
      const started = clock.now()
      let ttft = 0
      const state: ParseState = { text: '', sawDelta: false, error: null, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 } }

      return new Promise<ModelResult>((resolve, reject) => {
        const child = spawn(opts.command, cliArgs(dialect, req), { env, stdio: ['pipe', 'pipe', 'pipe'] })
        let buffer = ''
        let stderr = ''
        const onAbort = () => child.kill('SIGTERM')
        req.signal?.addEventListener('abort', onAbort, { once: true })

        const handleLine = (line: string) => {
          if (!line.trim()) return
          const delta = parseCliLine(dialect, line, state)
          if (delta) {
            if (!ttft) ttft = clock.now() - started
            onChunk?.(delta)
          }
        }
        child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
          buffer += chunk
          let nl: number
          while ((nl = buffer.indexOf('\n')) >= 0) {
            handleLine(buffer.slice(0, nl))
            buffer = buffer.slice(nl + 1)
          }
        })
        child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
          stderr = (stderr + chunk).slice(-2000)
        })
        child.on('error', (e: NodeJS.ErrnoException) => {
          req.signal?.removeEventListener('abort', onAbort)
          reject(new ProviderError(e.code === 'ENOENT' ? `Command "${opts.command}" not found on PATH` : e.message, false))
        })
        child.on('close', (code) => {
          req.signal?.removeEventListener('abort', onAbort)
          handleLine(buffer)
          if (req.signal?.aborted) return reject(new ProviderError('Request aborted', false))
          if (state.error) return reject(new ProviderError(state.error, true))
          if (code !== 0) return reject(new ProviderError(`${basename(opts.command)} exited with code ${code}: ${stderr.trim().split('\n').pop() ?? ''}`, true))
          resolve({
            text: state.text,
            usage: {
              ttftMs: ttft,
              durationMs: clock.now() - started,
              inputTokens: state.usage.input,
              outputTokens: state.usage.output,
              cacheReadTokens: state.usage.cacheRead,
              cacheCreationTokens: state.usage.cacheCreation
            }
          })
        })
        child.stdin.end(cliStdin(dialect, req))
      })
    }
  }
}
