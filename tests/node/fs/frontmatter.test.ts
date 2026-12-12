// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseConceptFile, splitFrontmatter, stringifyConcept, updateFrontmatter } from '../../../src/main/fs/frontmatter'
import { conceptText } from '../helpers'

describe('concept frontmatter', () => {
  it('[R-FS-04] parses a valid file and defaults related_raw to []', () => {
    const r = parseConceptFile(conceptText({ id: 'c_01', title: 'KiH' }, '## Body\n'))
    expect(r).toEqual({
      ok: true,
      frontmatter: { id: 'c_01', title: 'KiH', parent_id: 'root', status: 'exploring', related_raw: [], updated_at: '2026-12-12T00:00:00Z' },
      body: '## Body\n'
    })
  })

  it('[R-FS-04] keeps unknown fields such as Obsidian tags', () => {
    const r = parseConceptFile(conceptText({ extra: 'tags: [antibody]\n' }))
    expect(r.ok && r.frontmatter['tags']).toEqual(['antibody'])
  })

  it('[R-FS-04] reports an invalid status with its file line', () => {
    const r = parseConceptFile(conceptText({ status: 'learning' }))
    expect(r).toEqual({
      ok: false,
      reason: 'Frontmatter line 5: status must be one of blind_spot | exploring | mastered | needs_review, got "learning"',
      problem: { kind: 'field_enum', key: 'status', line: 5, allowed: ['blind_spot', 'exploring', 'mastered', 'needs_review'], got: 'learning' }
    })
  })

  it('[R-FS-04] reports a missing required field', () => {
    const r = parseConceptFile('---\nid: c_01\ntitle: T\nparent_id: root\nstatus: mastered\n---\n')
    expect(r).toEqual({ ok: false, reason: 'Frontmatter: updated_at is required', problem: { kind: 'field_required', key: 'updated_at' } })
  })

  it('[R-FS-04] reports missing frontmatter and YAML syntax errors', () => {
    expect(parseConceptFile('# Just markdown')).toEqual({ ok: false, reason: 'Missing frontmatter (file must start with a --- block)', problem: { kind: 'missing_frontmatter' } })
    const r = parseConceptFile('---\nid: c_01\ntitle: [unclosed\n---\n')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.reason).toMatch(/^Frontmatter line 3: invalid YAML/)
    expect(!r.ok && r.problem).toEqual({ kind: 'yaml_syntax', line: 3 })
  })

  it('[R-FS-05] updates fields while keeping order, unknown keys, comments and body', () => {
    const original = '---\n# pinned by me\nid: c_01\ntitle: KiH\nparent_id: root\nstatus: exploring # was blind\ntags: [a]\nupdated_at: "2026-12-12T00:00:00Z"\n---\n## Body\nkeep me\n'
    const updated = updateFrontmatter(original, { status: 'mastered', updated_at: '2026-12-13T00:00:00Z' })
    expect(updated).toBe(
      '---\n# pinned by me\nid: c_01\ntitle: KiH\nparent_id: root\nstatus: mastered # was blind\ntags: [a]\nupdated_at: "2026-12-13T00:00:00Z"\n---\n## Body\nkeep me\n'
    )
  })

  it('[R-FS-05] new files round-trip through parse', () => {
    const fm = { id: 'c_09', title: 'New', parent_id: 'root', status: 'blind_spot', related_raw: ['raw/a.pdf'], updated_at: '2026-12-12T00:00:00Z' }
    const text = stringifyConcept(fm, 'body\n')
    expect(splitFrontmatter(text).body).toBe('body\n')
    expect(parseConceptFile(text)).toEqual({ ok: true, frontmatter: fm, body: 'body\n' })
  })
})
