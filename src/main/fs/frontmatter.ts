import { isMap, isScalar, LineCounter, parseDocument, stringify, type Document } from 'yaml'
import type { ZodType } from 'zod'
import { CLAIM_STATUSES, CONCEPT_STATUSES, ClaimFrontmatterSchema, ConceptFrontmatterSchema, type ClaimFrontmatter, type ConceptFrontmatter } from '../../shared/schema'
import type { FileProblem } from '../../shared/workspace'

/** `---\n<yaml>\n---\n<body>`; the YAML block starts on file line 2. */
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n?---[ \t]*(?:\r?\n|$)/

export interface SplitFile {
  yaml: string | null
  body: string
}

export function splitFrontmatter(text: string): SplitFile {
  const m = FRONTMATTER.exec(text)
  if (!m) return { yaml: null, body: text }
  return { yaml: m[1] ?? '', body: text.slice(m[0].length) }
}

export type ParseResult<T = ConceptFrontmatter> = { ok: true; frontmatter: T; body: string } | { ok: false; reason: string; problem: FileProblem }

/** First file line of the YAML block (line 1 is the opening `---`). */
const YAML_FIRST_LINE = 2

function keyLine(doc: Document, counter: LineCounter, key: string): number | null {
  if (!isMap(doc.contents)) return null
  const pair = doc.contents.items.find((p) => isScalar(p.key) && p.key.value === key)
  const range = pair && isScalar(pair.key) ? pair.key.range : null
  return range ? counter.linePos(range[0]).line + YAML_FIRST_LINE - 1 : null
}

/** R-FS-04: parse and validate a concept file, reporting the first problem with its file line. */
export function parseConceptFile(text: string): ParseResult {
  return parseFrontmatterFile(text, ConceptFrontmatterSchema, CONCEPT_STATUSES)
}

/** R-CLM-01: the same validation for a claim file. */
export function parseClaimFile(text: string): ParseResult<ClaimFrontmatter> {
  return parseFrontmatterFile(text, ClaimFrontmatterSchema, CLAIM_STATUSES)
}

function parseFrontmatterFile<T>(text: string, schema: ZodType<T>, statuses: readonly string[]): ParseResult<T> {
  const { yaml, body } = splitFrontmatter(text)
  if (yaml === null) return { ok: false, reason: 'Missing frontmatter (file must start with a --- block)', problem: { kind: 'missing_frontmatter' } }

  const counter = new LineCounter()
  const doc = parseDocument(yaml, { lineCounter: counter, prettyErrors: false })
  const yamlError = doc.errors[0]
  if (yamlError) {
    const line = counter.linePos(yamlError.pos[0]).line + YAML_FIRST_LINE - 1
    return { ok: false, reason: `Frontmatter line ${line}: invalid YAML (${yamlError.code})`, problem: { kind: 'yaml_syntax', line } }
  }

  const raw = (doc.toJS() ?? {}) as Record<string, unknown>
  const result = schema.safeParse(raw)
  if (!result.success) {
    const issue = result.error.issues[0]!
    const key = String(issue.path[0] ?? '')
    const line = key ? keyLine(doc, counter, key) : null
    const required = issue.code === 'invalid_type' && issue.input === undefined
    const message = required ? 'is required' : issue.message
    const reason = line ? `Frontmatter line ${line}: ${key} ${message}` : `Frontmatter: ${key} ${message}`
    const problem: FileProblem = required
      ? { kind: 'field_required', key }
      : key === 'status' && issue.code === 'invalid_value'
        ? { kind: 'field_enum', key, line, allowed: [...statuses], got: String(raw[key]) }
        : { kind: 'field_invalid', key, line, message: issue.message }
    return { ok: false, reason, problem }
  }
  return { ok: true, frontmatter: result.data, body }
}

/** Serialize a brand-new concept file. */
export function stringifyConcept(frontmatter: Record<string, unknown>, body: string): string {
  return `---\n${stringify(frontmatter)}---\n${body}`
}

/** R-FS-05: update selected frontmatter fields, keeping order, unknown keys, comments and body intact. */
export function updateFrontmatter(text: string, patch: Record<string, unknown>): string {
  const m = FRONTMATTER.exec(text)
  if (!m) throw new Error('Cannot update frontmatter: file has no frontmatter block')
  const doc = parseDocument(m[1] ?? '')
  for (const [key, value] of Object.entries(patch)) doc.set(key, value)
  return `---\n${doc.toString({ flowCollectionPadding: false })}---\n${text.slice(m[0].length)}`
}
