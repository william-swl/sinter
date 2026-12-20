// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { lightFor, metricsOf, risksOf, type SourceFacts } from '../../../src/main/audit/light'
import type { AuditStatement } from '../../../src/shared/audit'

const pair = (supports: boolean, status: AuditStatement['pairs'][number]['status'] = 'valid') => ({ anchor: '[^raw/a.md#s1_chunk1]', status, supports })
const st = (verdict: AuditStatement['verdict'], pairs: AuditStatement['pairs'] = [pair(true)]): AuditStatement => ({ text: 's', verdict, reason: '', pairs })
const good: SourceFacts = { independent: 2, primarySupport: true, onlySynthetic: false, doubtful: false, singleNonPrimary: false }

describe('evidence light', () => {
  it('[R-AUD-01] coverage and accuracy match the worked example: 3 of 4 statements, 4 of 5 pairs', () => {
    const statements = [
      st('supported', [pair(true), pair(true)]),
      st('supported', [pair(true)]),
      st('supported', [pair(true)]),
      st('unsupported', [pair(false)])
    ]
    expect(metricsOf(statements)).toEqual({ coverage: 0.75, accuracy: 0.8 })
  })

  it('[R-AUD-01] a zero denominator is not computable, never full marks', () => {
    expect(metricsOf([])).toEqual({ coverage: null, accuracy: null })
    expect(metricsOf([st('supported', [])])).toEqual({ coverage: 1, accuracy: null })
    expect(lightFor({ kind: 'concept', statements: [st('supported', [])], facts: good }).light).not.toBe('green')
  })

  it('[R-AUD-01] a citation that no longer resolves never counts as supporting', () => {
    expect(metricsOf([st('supported', [pair(true, 'source_changed'), pair(true)])]).accuracy).toBe(0.5)
  })

  it('[R-AUD-02] no statement to verify stays pending', () => {
    expect(lightFor({ kind: 'claim', statements: [], facts: good })).toMatchObject({ light: 'pending', risks: [] })
  })

  it('[R-AUD-02] priority: red beats yellow beats green', () => {
    expect(lightFor({ kind: 'claim', statements: [st('contradicted'), st('unsupported', [pair(false)])], facts: good })).toMatchObject({ light: 'red', risks: expect.arrayContaining(['contradicted', 'unsupported']) })
    expect(lightFor({ kind: 'claim', statements: [st('supported', [pair(true, 'chunk_missing')])], facts: good })).toMatchObject({ light: 'red', risks: ['fabricated_anchor'] })
    expect(lightFor({ kind: 'claim', statements: [st('supported', [pair(true, 'source_missing')]), st('partial', [pair(false)])], facts: good }).light).toBe('red')
    expect(lightFor({ kind: 'claim', statements: [st('partial', [pair(false)])], facts: good })).toMatchObject({ light: 'yellow', risks: ['unsupported'] })
    expect(lightFor({ kind: 'claim', statements: [st('supported')], facts: good })).toMatchObject({ light: 'green', risks: [], coverage: 1, accuracy: 1 })
  })

  it('[R-AUD-02] each yellow cause is reported', () => {
    const one = [st('supported')]
    expect(lightFor({ kind: 'claim', statements: one, facts: { ...good, doubtful: true } })).toMatchObject({ light: 'yellow', risks: ['doubtful_source'] })
    expect(lightFor({ kind: 'claim', statements: one, facts: { ...good, onlySynthetic: true, primarySupport: false } })).toMatchObject({ light: 'yellow', risks: ['synthetic_only'] })
    expect(lightFor({ kind: 'claim', statements: one, facts: { ...good, singleNonPrimary: true } })).toMatchObject({ light: 'yellow', risks: ['single_chain'] })
    expect(lightFor({ kind: 'claim', statements: [st('supported', [pair(true, 'fingerprint_changed')])], facts: good })).toMatchObject({ light: 'yellow', risks: ['stale_source'] })
    expect(lightFor({ kind: 'claim', statements: [st('supported', [])], facts: good }).risks).toContain('uncited')
  })

  it('[R-AUD-02] a valid citation that does not support the statement says nothing about the chain of sources', () => {
    const notSupporting = [st('unsupported', [pair(false)])]
    expect(lightFor({ kind: 'claim', statements: notSupporting, facts: { ...good, singleNonPrimary: true, onlySynthetic: false } }).risks).not.toContain('single_chain')
    expect(lightFor({ kind: 'claim', statements: notSupporting, facts: { ...good, onlySynthetic: true } }).risks).not.toContain('synthetic_only')
  })

  it('[R-AUD-02] a claim needs a primary source behind a supporting citation, a concept does not', () => {
    const facts = { ...good, primarySupport: false }
    expect(lightFor({ kind: 'claim', statements: [st('supported')], facts })).toMatchObject({ light: 'yellow', risks: ['no_primary'] })
    expect(lightFor({ kind: 'concept', statements: [st('supported')], facts }).light).toBe('green')
  })

  it('[R-AUD-02] risks are empty when everything holds', () => {
    expect(risksOf([st('supported')], good)).toEqual([])
  })
})
