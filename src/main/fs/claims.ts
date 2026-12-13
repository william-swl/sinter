import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ClaimFrontmatter } from '../../shared/schema'
import { parseClaimFile } from './frontmatter'
import type { InvalidFile } from './concepts'

export const CLAIMS_DIR = 'claims'

export interface Claim extends ClaimFrontmatter {
  slug: string
  /** Workspace-relative path, e.g. `claims/knob-pairing.md`. */
  file: string
  body: string
}

/** The four parts of a claim document, in order (R-CLM-01). */
export const CLAIM_SECTIONS = ['Claim', 'Evidence', 'Failure conditions', 'Pending challenges'] as const
export type ClaimSection = (typeof CLAIM_SECTIONS)[number]

/** R-CLM-01: split a claim body into its `## Heading` parts; text before the first heading is ignored. */
export function claimSections(body: string): Record<ClaimSection, string> {
  const out = Object.fromEntries(CLAIM_SECTIONS.map((s) => [s, ''])) as Record<ClaimSection, string>
  let current: ClaimSection | null = null
  const lines: Record<string, string[]> = {}
  for (const line of body.split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading) {
      current = (CLAIM_SECTIONS as readonly string[]).includes(heading[1]!) ? (heading[1] as ClaimSection) : null
      if (current) lines[current] = []
      continue
    }
    if (current) lines[current]!.push(line)
  }
  for (const s of CLAIM_SECTIONS) out[s] = (lines[s] ?? []).join('\n').trim()
  return out
}

/** R-CLM-01: read claims/*.md; a file with bad frontmatter or a repeated id is reported, never half-loaded. */
export async function readClaimFiles(root: string): Promise<{ claims: Claim[]; invalid: InvalidFile[] }> {
  let names: string[]
  try {
    names = (await readdir(join(root, CLAIMS_DIR))).filter((n) => n.endsWith('.md')).sort()
  } catch {
    return { claims: [], invalid: [] }
  }
  const claims: Claim[] = []
  const invalid: InvalidFile[] = []
  const byId = new Map<string, Claim>()
  for (const name of names) {
    const file = `${CLAIMS_DIR}/${name}`
    const parsed = parseClaimFile(await readFile(join(root, file), 'utf-8'))
    if (!parsed.ok) {
      invalid.push({ file, reason: parsed.reason, problem: parsed.problem })
      continue
    }
    const claim: Claim = { ...parsed.frontmatter, slug: name.slice(0, -3), file, body: parsed.body }
    const first = byId.get(claim.id)
    if (first) invalid.push({ file, reason: `duplicate id "${claim.id}" (also in ${first.file})`, problem: { kind: 'duplicate_id', id: claim.id, otherFile: first.file } })
    else {
      byId.set(claim.id, claim)
      claims.push(claim)
    }
  }
  const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
  claims.sort((a, b) => collator.compare(a.title, b.title) || a.file.localeCompare(b.file))
  return { claims, invalid }
}
