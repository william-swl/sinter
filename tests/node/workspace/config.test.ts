// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG_YAML, parseConfig } from '../../../src/main/workspace/config'

describe('config.yaml', () => {
  it('[R-FS-10] the default config is valid and matches the roadmap example', () => {
    const { config, errors } = parseConfig(DEFAULT_CONFIG_YAML)
    expect(errors).toEqual([])
    expect(config.routing.chat_primary).toEqual({ provider: 'claude_cli', model: 'claude-opus-4-6' })
    // A fresh install points at tools any user can have, never at someone's local gateway.
    expect(JSON.stringify(config)).not.toContain('127.0.0.1')
    expect(Object.values(config.routing).every((r) => r!.provider in config.providers)).toBe(true)
    expect(config.execution).toEqual({
      compile_debounce_ms: 90000,
      cli_first_output_ms: 90000,
      cli_total_ms: 600000,
      max_concurrency: 3,
      max_retries: 2,
      circuit_breaker: { consecutive_failures: 4, max_tokens_per_10min: 300000 }
    })
  })

  it('[R-FS-10] fills omitted execution and observability fields with defaults', () => {
    const { config, errors } = parseConfig('providers:\n  c: { type: cli, command: claude }\nexecution:\n  max_retries: 5\n')
    expect(errors).toEqual([])
    expect(config.execution.max_retries).toBe(5)
    expect(config.execution.max_concurrency).toBe(3)
    expect(config.execution.circuit_breaker.consecutive_failures).toBe(4)
    expect(config.observability).toEqual({ log_full_prompts: false, retention_days: 7, max_log_size_mb: 200 })
  })

  it('[R-FS-10] reports every problem and falls back to the full default config', () => {
    const { config, errors } = parseConfig(
      'providers:\n  x: { type: telepathy }\nrouting:\n  chat_primary: { provider: ghost, model: m }\nexecution:\n  max_retries: -1\n'
    )
    expect(errors).toEqual(
      expect.arrayContaining([expect.stringMatching(/^config\.yaml: providers\.x(\.type)?: /), 'config.yaml: execution.max_retries: Too small: expected number to be >=0'])
    )
    expect(config.routing.chat_primary?.provider).toBe('claude_cli')
  })

  it('[R-FS-10] reports routing to an undefined provider', () => {
    const { errors } = parseConfig('providers:\n  c: { type: cli, command: claude }\nrouting:\n  chat_primary: { provider: ghost, model: m }\n')
    expect(errors).toEqual(['config.yaml: routing.chat_primary.provider: provider "ghost" is not defined'])
  })

  it('[R-FS-10] reports invalid YAML', () => {
    const { errors } = parseConfig('providers: [unclosed')
    expect(errors[0]).toMatch(/^config\.yaml: invalid YAML/)
  })
})
