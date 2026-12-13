/** Pure text helpers shared by the main process and the renderer. */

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
