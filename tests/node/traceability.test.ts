// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '../..')
const RULE = /R-[A-Z]+-\d{2}/g

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/** Rule ids defined as `### R-XX-NN` headings in docs/logic. */
function documentedRules(): Map<string, string> {
  const rules = new Map<string, string>()
  for (const file of walk(join(ROOT, 'docs/logic')).filter((f) => f.endsWith('.md'))) {
    for (const m of readFileSync(file, 'utf-8').matchAll(/^### (R-[A-Z]+-\d{2})\b/gm)) {
      const id = m[1] as string
      if (rules.has(id)) throw new Error(`${id} is defined twice (${rules.get(id)} and ${relative(ROOT, file)})`)
      rules.set(id, relative(ROOT, file))
    }
  }
  return rules
}

/** Rule ids referenced as `[R-XX-NN]` inside test files. */
function testedRules(): Map<string, string[]> {
  const refs = new Map<string, string[]>()
  for (const file of walk(join(ROOT, 'tests')).filter((f) => /\.test\.tsx?$/.test(f) && !f.endsWith('traceability.test.ts'))) {
    for (const m of readFileSync(file, 'utf-8').matchAll(/\[(R-[A-Z]+-\d{2})\]/g)) {
      const id = m[1] as string
      refs.set(id, [...(refs.get(id) ?? []), relative(ROOT, file)])
    }
  }
  return refs
}

describe('rule docs ↔ tests traceability', () => {
  it('rule ids use the R-XX-NN format', () => {
    expect('R-FS-01'.match(RULE)).toEqual(['R-FS-01'])
  })

  it('every documented rule has at least one test', () => {
    const tested = testedRules()
    const missing = [...documentedRules().entries()].filter(([id]) => !tested.has(id)).map(([id, doc]) => `${id} (${doc})`)
    expect(missing).toEqual([])
  })

  it('every rule referenced by a test is documented', () => {
    const documented = documentedRules()
    const unknown = [...testedRules().entries()].filter(([id]) => !documented.has(id)).map(([id, files]) => `${id} in ${files.join(', ')}`)
    expect(unknown).toEqual([])
  })
})
