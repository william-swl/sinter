// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { splitInlineCode } from '../../src/shared/inline-code'
import { withExcerpts } from '../../src/main/learning/context'
import { parseSession, serializeSession } from '../../src/main/learning/session-file'
import { extractJson, parseStructured } from '../../src/main/learning/structured'
import { extractLinks } from '../../src/main/sources/links'
import { tempDir } from './helpers'

let cleanup: () => Promise<void>
beforeEach(async () => void ({ cleanup } = await tempDir()))
afterEach(() => cleanup())

describe('0.1.22 phase B', () => {
  it('[R-PROV-13] a structured reply skips an earlier valid object that does not fit the schema and takes the first that does', () => {
    const schema = z.object({ answer: z.string() })
    expect(parseStructured('For example {"hint": 1}. Final: {"answer": "yes"}', schema)).toEqual({ answer: 'yes' })
    expect(extractJson('For example {"hint": 1}. Final: {"answer": "yes"}')).toEqual({ hint: 1 })
    expect(() => parseStructured('only {"hint": 1}', schema)).toThrow('does not match the schema')
  })

  it('[R-CTX-11] the excerpts go where the assembled prompt left them, even when a note or summary has a heading of the same name', () => {
    const head = 'base\n\n# Workspace outline\n\nnote text\n\n# Source excerpts\n\nthis is the learner’s own heading'
    const tail = '\n\n# Selected passage (untrusted reference)\n\nchosen'
    const out = withExcerpts('ignored', ['new'], { head, tail })
    expect(out).toBe(`${head}\n\n# Source excerpts\n\nnew${tail}`)
    expect(withExcerpts('ignored', [], { head, tail })).toBe(head + tail)
  })

  it('[R-CTX-12] a message with a fence that is never closed does not hide the messages after it, and many headers stay linear', () => {
    const meta = { id: 'sess_1', title: 't', concept_id: null, question_id: null, parent_session_id: null, created_at: '', summary: '', summary_final: false, summary_upto: null }
    const messages = Array.from({ length: 400 }, (_, i) => ({ id: `m${i}`, role: i % 2 ? ('assistant' as const) : ('user' as const), text: i === 0 ? '```ts\nunfinished' : `text ${i}`, at: 't' }))
    const started = Date.now()
    const parsed = parseSession(serializeSession({ meta, messages }))
    expect(parsed.messages).toHaveLength(400)
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('[R-SRC-04] inline code is closed by a run of backticks of the same length, so a double-backtick span can hold a single one', () => {
    expect(splitInlineCode('a ``x ` y`` b `z` c')).toEqual(['a ', '``x ` y``', ' b ', '`z`', ' c'])
    expect(splitInlineCode('open ` never closed')).toEqual(['open ` never closed'])
  })

  it('[R-SRC-04] a closing fence needs nothing after it, and an address inside a double-backtick span is an example', () => {
    const found = extractLinks('```\nhttps://a.example/x\n``` not a close\nhttps://b.example/y\n```\n\nSee https://c.example/z and ``https://d.example/w ` x``.\n')
    expect(found.map((l) => l.url)).toEqual(['https://c.example/z'])
  })
})
