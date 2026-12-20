import type { AuditStatement, Risk } from '../../shared/audit'
import type { EvidenceLight } from '../../shared/schema'

export interface Metrics {
  coverage: number | null
  accuracy: number | null
}

/**
 * R-AUD-01: coverage = statements fully supported ÷ statements to verify; accuracy = citation pairs that really
 * support their statement ÷ all citation pairs. A zero denominator is "not computable" (null), never full marks.
 */
export function metricsOf(statements: readonly AuditStatement[]): Metrics {
  const pairs = statements.flatMap((s) => s.pairs)
  return {
    coverage: statements.length ? statements.filter((s) => s.verdict === 'supported').length / statements.length : null,
    accuracy: pairs.length ? pairs.filter((p) => p.status === 'valid' && p.supports).length / pairs.length : null
  }
}

export interface SourceFacts {
  /** Independent sources behind the valid citations (R-SRC-03). */
  independent: number
  /** At least one valid, supporting citation comes from a primary-tier source. */
  primarySupport: boolean
  /** Every cited source is an AI report or chat. */
  onlySynthetic: boolean
  /** A cited source is undecided, out of domain or carries a doubt. */
  doubtful: boolean
  /** The single independent source is not primary (a chain of quotes, not the origin). */
  singleNonPrimary: boolean
}

/** R-AUD-02: the risks that keep a light from being green. Priority of the light follows from them. */
export function risksOf(statements: readonly AuditStatement[], facts: SourceFacts): Risk[] {
  const risks = new Set<Risk>()
  for (const s of statements) {
    if (s.verdict === 'contradicted') risks.add('contradicted')
    if (s.verdict === 'unsupported' || s.verdict === 'partial') risks.add('unsupported')
    if (s.pairs.length === 0) risks.add('uncited')
    for (const p of s.pairs) {
      if (p.status === 'source_missing' || p.status === 'chunk_missing') risks.add('fabricated_anchor')
      if (p.status === 'fingerprint_changed' || p.status === 'source_changed') risks.add('stale_source')
    }
  }
  const cited = statements.some((s) => s.pairs.some((p) => p.status === 'valid'))
  if (cited && facts.doubtful) risks.add('doubtful_source')
  // How many sources stand behind the claim is judged only on citations that really support it: a valid citation that does not support says nothing about the chain.
  const supporting = statements.some((s) => s.pairs.some((p) => p.status === 'valid' && p.supports))
  if (supporting && facts.onlySynthetic) risks.add('synthetic_only')
  if (supporting && !facts.onlySynthetic && facts.singleNonPrimary) risks.add('single_chain')
  return [...risks]
}

/**
 * R-AUD-02: nothing to verify → pending. A contradiction, an invented anchor or an overstated claim → red.
 * Missing, doubtful, stale, single-chain or synthetic-only evidence → yellow. Green only with both metrics at 100%,
 * no risk at all and, for a claim, a verifiable primary source behind a supporting citation.
 */
export function lightFor(input: { kind: 'claim' | 'concept'; statements: readonly AuditStatement[]; facts: SourceFacts }): { light: EvidenceLight; risks: Risk[] } & Metrics {
  const { statements, facts, kind } = input
  const metrics = metricsOf(statements)
  if (statements.length === 0) return { light: 'pending', risks: [], ...metrics }
  const risks = risksOf(statements, facts)
  if (risks.includes('contradicted') || risks.includes('fabricated_anchor')) return { light: 'red', risks, ...metrics }
  const perfect = metrics.coverage === 1 && metrics.accuracy === 1
  if (risks.length > 0 || !perfect) return { light: 'yellow', risks, ...metrics }
  if (kind === 'claim' && !facts.primarySupport) return { light: 'yellow', risks: [...risks, 'no_primary'], ...metrics }
  return { light: 'green', risks, ...metrics }
}
