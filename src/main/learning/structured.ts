import { z } from 'zod'
import { ProviderError } from '../providers/types'
import type { ProviderRouter, RouterRequest } from '../providers/router'
import type { TaskType } from '../../shared/schema'

/** R-PROV-13: JSON-returning background calls, validated with zod before use. */

export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { target: 'draft-7' }) as Record<string, unknown>
}

/** Appended to the system prompt for providers without native JSON-schema support. */
export function schemaInstruction(jsonSchema: Record<string, unknown>): string {
  return `\n\nRespond with only a JSON object that matches this JSON Schema. No prose, no code fences.\n${JSON.stringify(jsonSchema)}`
}

/** The first brace-balanced `{…}` in `text` that is valid JSON, ignoring braces inside strings; a code fence around it is simply skipped. */
export function extractJson(text: string): unknown {
  // Fences are outside the object and never reached; backticks inside a string value (a code sample) are part of it.
  let start = text.indexOf('{')
  if (start < 0) throw new SyntaxError('No JSON object found in the reply')
  let failure: unknown = new SyntaxError('Unbalanced JSON object in the reply')
  // A `{x}` in the introduction is not the answer: each opening brace is tried in turn.
  for (; start >= 0; start = text.indexOf('{', start + 1)) {
    const end = balancedEnd(text, start)
    if (end < 0) continue
    try {
      return JSON.parse(text.slice(start, end + 1))
    } catch (e) {
      failure = e
    }
  }
  throw failure
}

/** The index of the `}` that closes the `{` at `start`, or -1. */
function balancedEnd(text: string, start: number): number {
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) return i
  }
  return -1
}

export function parseStructured<T>(text: string, schema: z.ZodType<T>): T {
  let raw: unknown
  try {
    raw = extractJson(text)
  } catch (e) {
    throw new ProviderError(`Model reply is not valid JSON: ${(e as Error).message}`, true)
  }
  const result = schema.safeParse(raw)
  if (!result.success) {
    const issue = result.error.issues[0]!
    throw new ProviderError(`Model reply does not match the schema: ${issue.path.join('.') || '(root)'}: ${issue.message}`, true)
  }
  return result.data
}

/** Invoke `task` and return validated JSON; one extra attempt when the reply is malformed. */
export async function invokeJson<T>(router: ProviderRouter, task: TaskType, req: RouterRequest, schema: z.ZodType<T>): Promise<T> {
  const jsonSchema = toJsonSchema(schema)
  for (let attempt = 0; ; attempt++) {
    const result = await router.invoke(task, { ...req, jsonSchema })
    try {
      return parseStructured(result.text, schema)
    } catch (e) {
      if (attempt >= 1) throw e
    }
  }
}
