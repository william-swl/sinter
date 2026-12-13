#!/usr/bin/env node
// Replays Claude CLI `--output-format stream-json --include-partial-messages` lines (format per R-PROV-08).
import { readFileSync, writeFileSync } from 'node:fs'

if (process.argv.includes('--version')) {
  console.log('2.1.332 (Claude Code)')
  process.exit(0)
}
let stdin = ''
process.stdin.setEncoding('utf8').on('data', (c) => (stdin += c)).on('end', () => {
  const fileAt = process.argv.indexOf('--system-prompt-file')
  const systemFile = fileAt >= 0 ? readFileSync(process.argv[fileAt + 1], 'utf8') : undefined
  if (process.env.FAKE_CAPTURE) writeFileSync(process.env.FAKE_CAPTURE, JSON.stringify({ argv: process.argv.slice(2), stdin, systemFile }))
  const mode = process.env.FAKE_MODE ?? 'ok'
  const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
  if (mode === 'exit1') {
    process.stderr.write('boom: something broke\n')
    process.exit(1)
  }
  if (mode === 'stubborn') {
    process.on('SIGTERM', () => {})
    setInterval(() => {}, 1000)
    return
  }
  if (mode === 'hang') {
    setInterval(() => {}, 1000)
    return
  }
  out({ type: 'system', subtype: 'init', model: 'claude-opus-4-6' })
  process.stdout.write('not json noise\n')
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hel' } } })
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'lo' } } })
  out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello' }] } })
  if (mode === 'error-result') out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'model overloaded' })
  else out({ type: 'result', subtype: 'success', is_error: false, result: 'Hello', usage: { input_tokens: 120, output_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 } })
})
