#!/usr/bin/env node
// Replays `codex exec --json` JSONL events (format per R-PROV-09/R-PROV-15).
import { createHash } from 'node:crypto'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

if (process.argv.includes('--version')) {
  console.log('codex-cli 0.80.0')
  process.exit(0)
}

const argv = process.argv.slice(2)
const images = argv.flatMap((arg, i) => (arg === '--image' ? [argv[i + 1]] : [])).filter(Boolean)
let stdin = ''
process.stdin
  .setEncoding('utf8')
  .on('data', (c) => (stdin += c))
  .on('end', () => {
    const imageInfo = images.map((path) => {
      const stat = statSync(path)
      const bytes = readFileSync(path)
      return {
        path,
        mode: stat.mode & 0o777,
        dirMode: statSync(dirname(path)).mode & 0o777,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytes: bytes.length
      }
    })
    if (process.env.FAKE_CAPTURE) writeFileSync(process.env.FAKE_CAPTURE, JSON.stringify({ argv, stdin, images: imageInfo, pid: process.pid }))
    const mode = process.env.FAKE_MODE ?? 'ok'
    const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)

    if (mode === 'image-unsupported') {
      process.stderr.write('the selected model does not support image input\n')
      process.exit(1)
    }
    if (mode === 'exit1') {
      process.stderr.write('boom: something broke\n')
      process.exit(1)
    }
    out({ type: 'thread.started', thread_id: 't1' })
    out({ type: 'turn.started' })
    out({ type: 'item.completed', item: { id: 'i0', type: 'reasoning', text: 'thinking' } })
    out({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'First.' } })
    if (mode === 'updated') {
      out({ type: 'item.updated', item: { id: 'i2', type: 'agent_message', text: 'Second' } })
      out({ type: 'item.updated', item: { id: 'i2', type: 'agent_message', text: 'Second.' } })
      out({ type: 'item.completed', item: { id: 'i2', type: 'agent_message', text: 'Second.' } })
    } else {
      out({ type: 'item.completed', item: { id: 'i2', type: 'agent_message', text: 'Second.' } })
    }
    if (mode === 'fail') {
      out({ type: 'turn.failed', error: { message: 'rate limited' } })
      return
    }
    out({ type: 'turn.completed', usage: { input_tokens: 50, cached_input_tokens: 30, output_tokens: 7 } })
    if (mode === 'late-exit') {
      // Reproduces a process that keeps running after the turn has completed.
      setInterval(() => {}, 1000)
    }
  })
