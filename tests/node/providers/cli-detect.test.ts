// @vitest-environment node
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { codexDefaultModel, detectClis } from '../../../src/main/providers/cli-detect'
import { resolveCommand } from '../../../src/main/providers/command'
import { GlobalProviders } from '../../../src/main/providers/global-config'
import { providersYamlFor } from '../../../src/main/workspace/config'
import type { DetectedCli } from '../../../src/shared/settings'
import { tempDir, writeFiles } from '../helpers'

let dir: string
let cleanup: () => Promise<void>
beforeEach(async () => ({ dir, cleanup } = await tempDir()))
afterEach(() => cleanup())

const exe = async (path: string) => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, '#!/bin/sh\n')
  await chmod(path, 0o755)
}
const log: string[] = []
const detect = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform = 'linux') => detectClis(env, { home: join(dir, 'home'), platform, version: async (f) => `v of ${f.split('/').pop()}`, log: (m) => log.push(m) })
const cli = (over: Partial<DetectedCli>): DetectedCli => ({ dialect: 'claude', id: 'claude_cli', command: 'claude', installed: true, version: '1', authStatus: 'ready', defaultModel: null, models: [], cacheMissing: false, ...over })

describe('finding the local tools', () => {
  it('[R-PROV-27] a command is found on the PATH (the execute bit on Unix, PATHEXT and `;` on Windows) and by a path', async () => {
    await exe(join(dir, 'tool'))
    await writeFile(join(dir, 'plain'), 'x')
    await writeFile(join(dir, 'win.CMD'), 'x')
    expect(await resolveCommand('tool', { PATH: `/nope:${dir}` }, 'linux')).toBe(join(dir, 'tool'))
    expect(await resolveCommand('plain', { PATH: dir }, 'linux')).toBeNull()
    expect(await resolveCommand(join(dir, 'tool'), {}, 'linux')).toBe(join(dir, 'tool'))
    expect(await resolveCommand('win', { PATH: `C:\\none;${dir}`, PATHEXT: '.EXE;.CMD' }, 'win32')).toContain('win.CMD')
  })

  it('[R-PROV-27] the default model is the top-level `model` of Codex’s config.toml, never one inside a table', () => {
    expect(codexDefaultModel('# c\nmodel = "gpt-5-codex"\n[profiles.x]\nmodel = "other"\n')).toBe('gpt-5-codex')
    expect(codexDefaultModel('[profiles.x]\nmodel = "other"\n')).toBeNull()
    expect(codexDefaultModel('model_provider = "x"\n')).toBeNull()
  })

  it('[R-PROV-27] a tool that is not installed is reported as such, and one that is installed shows version, login, default model and models', async () => {
    const bin = join(dir, 'bin')
    await writeFiles(dir, {
      'home/.codex/auth.json': '{}',
      'home/.codex/config.toml': 'model = "gpt-9"\n',
      'home/.codex/models_cache.json': JSON.stringify({ models: [{ slug: 'gpt-5', visibility: 'list', priority: 1 }, { slug: 'hidden', visibility: 'hide' }] })
    })
    await exe(join(bin, 'codex'))
    const [claude, codex] = await detect({ PATH: bin })
    expect(claude).toMatchObject({ id: 'claude_cli', installed: false, models: [], cacheMissing: false })
    expect(codex).toMatchObject({
      id: 'codex_cli',
      installed: true,
      version: 'v of codex',
      authStatus: 'ready',
      defaultModel: 'gpt-9',
      models: [{ id: 'gpt-9', isDefault: true }, { id: 'gpt-5' }],
      cacheMissing: false
    })
  })

  it('[R-PROV-27] installed but not signed in, and installed without a model list, are told apart from ready', async () => {
    const bin = join(dir, 'bin')
    await exe(join(bin, 'codex'))
    await exe(join(bin, 'claude'))
    const empty = await detect({ PATH: bin })
    expect(empty[1]).toMatchObject({ authStatus: 'unauthenticated', cacheMissing: true, models: [] })
    // Claude keeps its login in the keychain on macOS: that is "unknown", not "unauthenticated"; an API key or a credentials file is ready.
    expect((await detect({ PATH: bin }, 'darwin'))[0]!.authStatus).toBe('unknown')
    expect((await detect({ PATH: bin }, 'linux'))[0]!.authStatus).toBe('unauthenticated')
    expect((await detect({ PATH: bin, ANTHROPIC_API_KEY: 'k' }))[0]!.authStatus).toBe('ready')
    await writeFiles(dir, { 'home/.claude/.credentials.json': '{}', 'home/.claude/settings.json': '{ "model": "opus" }' })
    expect((await detect({ PATH: bin }))[0]).toMatchObject({ authStatus: 'ready', defaultModel: 'opus', models: [{ id: 'opus', isDefault: true }] })
    // A damaged settings file is logged and read as nothing; the file is not touched.
    await writeFiles(dir, { 'home/.claude/settings.json': '{ nope' })
    expect((await detect({ PATH: bin }))[0]!.defaultModel).toBeNull()
    expect(log.some((m) => m.includes('settings.json is damaged'))).toBe(true)
    expect(await readFile(join(dir, 'home/.claude/settings.json'), 'utf-8')).toBe('{ nope')
  })
})

describe('the first providers.yaml', () => {
  it('[R-PROV-27] only a tool that is really installed is routed, the signed-in one with models first; with none, nothing is routed', () => {
    const claude = cli({ authStatus: 'unknown', defaultModel: 'opus' })
    const codex = cli({ dialect: 'codex', id: 'codex_cli', command: 'codex', defaultModel: 'gpt-5', models: [{ id: 'gpt-5', isDefault: true }] })
    expect(providersYamlFor([claude, codex])).toContain('chat_primary: { provider: "codex_cli", model: "gpt-5" }')
    expect(providersYamlFor([cli({ defaultModel: 'opus' }), cli({ dialect: 'codex', id: 'codex_cli', installed: false })])).toContain('pdf_vision: { provider: "claude_cli", model: "opus" }')
    expect(providersYamlFor([cli({ installed: false }), cli({ dialect: 'codex', id: 'codex_cli', installed: false })])).toMatch(/routing: \{\}/)
    // Codex without any model to name cannot be routed.
    expect(providersYamlFor([cli({ dialect: 'codex', id: 'codex_cli' })])).toMatch(/routing: \{\}/)
  })

  it('[R-PROV-27] a missing file is created from the detection, once; an existing one is left alone', async () => {
    const path = join(dir, 'providers.yaml')
    let asked = 0
    const globals = new GlobalProviders(path, async () => (asked++, [cli({ defaultModel: 'opus' })]))
    const first = await globals.load()
    expect(first.config.routing.chat_primary).toEqual({ provider: 'claude_cli', model: 'opus' })
    expect(Object.keys(first.config.providers)).toEqual(['claude_cli', 'codex_cli', 'direct_api'])
    await globals.load()
    expect(asked).toBe(1)
    expect(await readFile(path, 'utf-8')).toContain('model: "opus"')
  })
})
