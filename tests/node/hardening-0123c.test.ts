// @vitest-environment node
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildBrief } from '../../src/main/brief/brief'
import { InternalWrites } from '../../src/main/fs/internal-writes'
import { Writer } from '../../src/main/fs/writer'
import { readClaimFiles } from '../../src/main/fs/claims'
import { createClaim } from '../../src/main/learning/claims'
import { indexRawFile, tempDir } from './helpers'

let dir: string
let cleanup: () => Promise<void>
beforeEach(async () => void ({ dir, cleanup } = await tempDir()))
afterEach(() => cleanup())

describe('0.1.23 phase C', () => {
  it('[R-BRIEF-01] an indented scope line is found and cut off, every scope line goes, and a source whose name holds a # is still located', async () => {
    const writer = new Writer(dir, new InternalWrites())
    const anchor = await indexRawFile(dir, 'raw/a#b.md', 'The CH3 interface forms a knob and a cavity.', { title: 'Paper' })
    const made = await createClaim(dir, writer, { title: 'Knobs', claim: 'Knobs pair chains.', scope: 'IgG1 only.', evidence: [`The CH3 interface forms a knob and a cavity. ${anchor}`], failure_conditions: [] })
    if (made === 'invalid') throw new Error('claim')
    const file = join(dir, (await readClaimFiles(dir)).claims.find((c) => c.id === made.id)!.file)
    const text = await readFile(file, 'utf-8')
    await writeFile(file, text.replace('Scope: IgG1 only.', '  Scope: IgG1 only.\nScope: and more.'))
    const b = await buildBrief({ root: dir, ledger: [{ match: 'Paper', tier: 'primary', domains: [] }] }, { concepts: [], claims: [made.id] })
    expect(b.markdown).toContain('IgG1 only.')
    expect(b.markdown).not.toMatch(/- \*\*Knobs\*\*: Knobs pair chains\.\s*Scope/)
    expect(b.markdown).not.toContain('and more.\n  - ')
    // The anchor with a # in the file name is expanded with its location, not flagged as unverified.
    expect(b.markdown).toContain('(raw/a#b.md')
    expect(b.markdown).not.toContain('could not be verified')
  })
})
