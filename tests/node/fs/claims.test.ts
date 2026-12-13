// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claimSections, readClaimFiles } from '../../../src/main/fs/claims'
import { buildTree } from '../../../src/main/fs/concepts'
import { parseClaimFile } from '../../../src/main/fs/frontmatter'
import { renderIndex } from '../../../src/main/fs/index-projection'
import { isSnapshotted } from '../../../src/main/fs/writer'
import { claimText, conceptText, tempDir, writeFiles } from '../helpers'
import { loadConceptTree } from '../../../src/main/fs/concepts'

describe('claim files', () => {
  it('[R-CLM-01] parses a claim and fills the light defaults', () => {
    const parsed = parseClaimFile(claimText({ related_concepts: ['c_01'], related_raw: ['raw/a.pdf'] }))
    expect(parsed).toMatchObject({
      ok: true,
      frontmatter: { id: 'cl_01', status: 'hypothesis', related_concepts: ['c_01'], related_raw: ['raw/a.pdf'], evidence_light: 'pending', rigor_light: 'untested', impact_alert: false }
    })
  })

  it('[R-CLM-01] reports the line of a bad status, a bad id and a missing title', () => {
    const status = parseClaimFile(claimText({ status: 'proven' }))
    expect(status).toMatchObject({ ok: false, problem: { kind: 'field_enum', key: 'status', allowed: ['hypothesis', 'contested', 'supported_conditional', 'falsified'], got: 'proven' } })
    expect(parseClaimFile(claimText({ id: 'c_01' }))).toMatchObject({ ok: false, problem: { kind: 'field_invalid', key: 'id' } })
    expect(parseClaimFile(claimText({ title: undefined }).replace(/title: undefined\n/, ''))).toMatchObject({ ok: false, problem: { kind: 'field_required', key: 'title' } })
    expect(parseClaimFile('no frontmatter')).toMatchObject({ ok: false, problem: { kind: 'missing_frontmatter' } })
  })

  it('[R-CLM-01] a concept status is not a claim status, and the lights only accept their own values', () => {
    expect(parseClaimFile(claimText({ status: 'mastered' })).ok).toBe(false)
    expect(parseClaimFile(claimText({ evidence_light: 'blue' })).ok).toBe(false)
    expect(parseClaimFile(claimText({ rigor_light: 'green' })).ok).toBe(false)
  })

  it('[R-CLM-01] splits the four sections and ignores unknown headings and the text before them', () => {
    const body = 'intro\n\n## Claim\n\nA.\n\n## Evidence\n\n- e1\n- e2\n\n## Notes\n\nignored\n\n## Failure conditions\n\n1. f\n\n## Pending challenges\n\nNone yet.\n'
    expect(claimSections(body)).toEqual({ Claim: 'A.', Evidence: '- e1\n- e2', 'Failure conditions': '1. f', 'Pending challenges': 'None yet.' })
    expect(claimSections('')).toEqual({ Claim: '', Evidence: '', 'Failure conditions': '', 'Pending challenges': '' })
  })

  describe('on disk', () => {
    let dir: string
    let cleanup: () => Promise<void>
    beforeEach(async () => {
      ;({ dir, cleanup } = await tempDir())
    })
    afterEach(() => cleanup())

    it('[R-CLM-01] a missing folder means no claims; bad files and repeated ids are isolated; the rest sort by title', async () => {
      expect(await readClaimFiles(dir)).toEqual({ claims: [], invalid: [] })
      await writeFiles(dir, {
        'claims/b.md': claimText({ id: 'cl_b', title: 'Beta' }),
        'claims/a.md': claimText({ id: 'cl_a', title: 'Alpha' }),
        'claims/dup.md': claimText({ id: 'cl_a', title: 'Alpha again' }),
        'claims/bad.md': claimText({ status: 'maybe' }),
        'claims/notes.txt': 'ignored'
      })
      const { claims, invalid } = await readClaimFiles(dir)
      expect(claims.map((c) => [c.id, c.slug, c.file])).toEqual([
        ['cl_a', 'a', 'claims/a.md'],
        ['cl_b', 'b', 'claims/b.md']
      ])
      expect(invalid.map((i) => [i.file, i.problem.kind]).sort()).toEqual([
        ['claims/bad.md', 'field_enum'],
        ['claims/dup.md', 'duplicate_id']
      ])
    })

    it('[R-CLM-02] INDEX gains mastered, exploring and active-claim lists only when claims exist, and never counts claims as mastered', async () => {
      await writeFiles(dir, {
        'concepts/a.md': conceptText({ id: 'c_a', title: 'Alpha', status: 'mastered' }),
        'concepts/b.md': conceptText({ id: 'c_b', title: 'Beta', status: 'exploring' }),
        'concepts/c.md': conceptText({ id: 'c_c', title: 'Gamma', status: 'blind_spot' }),
        'claims/k.md': claimText({ id: 'cl_k', title: 'Knobs', status: 'contested' }),
        'claims/f.md': claimText({ id: 'cl_f', title: 'Flat earth', status: 'falsified' })
      })
      const tree = await loadConceptTree(dir)
      const { claims } = await readClaimFiles(dir)
      const withClaims = renderIndex(tree, claims)
      expect(withClaims).toContain('Mastered: 1 / 3')
      expect(withClaims).toContain('## Mastered\n\n- [[a]] · Alpha')
      expect(withClaims).toContain('## Exploring and blind spots\n\n- [[b]] · Beta\n- [[c]] · Gamma')
      expect(withClaims).toContain('## Active claims\n\n- [[k]] · Knobs · contested')
      expect(withClaims).not.toContain('Flat earth')
      expect(renderIndex(tree)).not.toContain('## Active claims')
      expect(renderIndex(tree)).not.toContain('## Mastered')
      expect(renderIndex(buildTree([]), [])).toBe(renderIndex(buildTree([])))
      expect(renderIndex(buildTree([]), claims)).toContain('## Mastered\n\n_None._')
    })
  })

  it('[R-CLM-03] claim files are snapshotted like concepts, other folders are not', () => {
    expect(isSnapshotted('claims/knobs.md')).toBe(true)
    expect(isSnapshotted('concepts/knobs.md')).toBe(true)
    expect(isSnapshotted('claims/sub/x.md')).toBe(false)
    expect(isSnapshotted('raw/x.md')).toBe(false)
  })
})
