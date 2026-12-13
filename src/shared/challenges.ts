/** R-AUD-06: the challenge list kept under `## Pending challenges`. Pure text, shared with the renderer. */

export const CHALLENGE_KINDS = ['hidden_variable', 'alternative', 'counterexample', 'critical_value', 'blind_spot'] as const
export type ChallengeKind = (typeof CHALLENGE_KINDS)[number]
/** `[ ]` open · `[q]` turned into a question · `[a]` rebuttal archived · `[i]` ignored. */
export type ChallengeState = 'open' | 'queued' | 'archived' | 'ignored'
export interface Challenge {
  id: string
  kind: ChallengeKind
  text: string
  state: ChallengeState
  /** Archived rebuttal, if one was written. */
  note: string
}

const MARK: Record<ChallengeState, string> = { open: ' ', queued: 'q', archived: 'a', ignored: 'i' }
const STATE_OF = Object.fromEntries(Object.entries(MARK).map(([state, mark]) => [mark, state])) as Record<string, ChallengeState>
export const CHALLENGE_LINE = /^- \[( |q|a|i)\] (ch_[0-9a-f]{8}) · ([a-z_]+) · (.*?)(?: — rebuttal: (.*))?$/

/** R-AUD-06: the challenges written under `## Pending challenges`; other text in the section is left alone. */
export function parseChallenges(section: string): Challenge[] {
  const out: Challenge[] = []
  for (const line of section.split('\n')) {
    const m = CHALLENGE_LINE.exec(line.trim())
    if (m && (CHALLENGE_KINDS as readonly string[]).includes(m[3]!)) out.push({ id: m[2]!, kind: m[3] as ChallengeKind, text: m[4]!, state: STATE_OF[m[1]!]!, note: m[5] ?? '' })
  }
  return out
}
export const challengeLine = (c: Challenge) => `- [${MARK[c.state]}] ${c.id} · ${c.kind} · ${c.text.replace(/\s+/g, ' ')}${c.note ? ` — rebuttal: ${c.note.replace(/\s+/g, ' ')}` : ''}`
