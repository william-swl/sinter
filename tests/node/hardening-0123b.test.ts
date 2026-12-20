// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { budgetWeight } from '../../src/main/providers/router'

describe('0.1.23 phase B', () => {
  it('[R-PROV-05] a gateway that reports more cached tokens than input tokens does not make the budget weight negative', () => {
    const usage = { ttftMs: 1, durationMs: 1, inputTokens: 100, outputTokens: 10, cacheReadTokens: 300, cacheCreationTokens: 0 }
    expect(budgetWeight(usage)).toBe(300 * 0.1 + 10)
    expect(budgetWeight({ ...usage, inputTokens: 1000, cacheReadTokens: 0 })).toBe(1010)
  })
})
