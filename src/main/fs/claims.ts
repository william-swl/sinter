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

export { CLAIM_SECTIONS, claimSections, type ClaimSection } from '../../shared/claim-text'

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
    let text: string
    try {
      text = await readFile(join(root, file), 'utf-8')
    } catch (e) {
      // Deleted or locked between listing and reading: it is simply not there this time.
      if (['ENOENT', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) continue
      throw e
    }
    const parsed = parseClaimFile(text)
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
