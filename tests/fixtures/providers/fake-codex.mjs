#!/usr/bin/env node
// Replays `codex exec --json` JSONL events (format per R-PROV-09).
import { writeFileSync } from 'node:fs'

if (process.argv.includes('--version')) {
  console.log('codex-cli 0.80.0')
  process.exit(0)
}
let stdin = ''
process.stdin.setEncoding('utf8').on('data', (c) => (stdin += c)).on('end', () => {
  if (process.env.FAKE_CAPTURE) writeFileSync(process.env.FAKE_CAPTURE, JSON.stringify({ argv: process.argv.slice(2), stdin }))
  const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
  out({ type: 'thread.started', thread_id: 't1' })
  out({ type: 'item.completed', item: { id: 'i0', type: 'reasoning', text: 'thinking' } })
  out({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'First.' } })
  out({ type: 'item.completed', item: { id: 'i2', type: 'agent_message', text: 'Second.' } })
  if (process.env.FAKE_MODE === 'fail') out({ type: 'turn.failed', error: { message: 'rate limited' } })
  else out({ type: 'turn.completed', usage: { input_tokens: 50, cached_input_tokens: 30, output_tokens: 7 } })
})
