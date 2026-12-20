import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { CliDialect } from '../../shared/cli-dialect'

/** R-PROV-20: what to do with a read that failed — a missing file just means no catalog yet; a damaged or unreadable one is logged and gives no candidates, and nothing is ever written back. */
function failed(file: string, e: unknown, log: (m: string) => void): [] {
  const code = (e as NodeJS.ErrnoException).code
  if (code === 'ENOENT') return []
  log(`cli models: ${code ? `cannot read ${file} (${code}, retried on the next open)` : `${file} is damaged`}`)
  return []
}

async function readJson(file: string, log: (m: string) => void): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf-8'))
  } catch (e) {
    failed(file, e, log)
    return undefined
  }
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** Codex: `models_cache.json` lists every model with a `visibility`; only `list` ones are shown, best (lowest `priority`) first. */
async function codexModels(env: NodeJS.ProcessEnv, log: (m: string) => void, home: string): Promise<string[]> {
  const root = env.CODEX_HOME || join(home, '.codex')
  const doc = obj(await readJson(join(root, 'models_cache.json'), log))
  return list(doc.models)
    .map(obj)
    .filter((m) => m.visibility === 'list' && typeof m.slug === 'string' && m.slug)
    .sort((a, b) => (Number(a.priority) || 0) - (Number(b.priority) || 0))
    .map((m) => m.slug as string)
}

/** Claude Code: the newest `*-cc.json` in the model catalog, else the newest `published-*.json`; only the `main` section is offered. */
async function claudeModels(env: NodeJS.ProcessEnv, log: (m: string) => void, home: string): Promise<string[]> {
  const dir = join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'cache', 'model-catalog')
  let names: string[]
  try {
    names = await readdir(dir)
  } catch (e) {
    return failed(dir, e, log)
  }
  const newest = async (pick: (n: string) => boolean): Promise<string | undefined> => {
    const dated = await Promise.all(
      names.filter(pick).map(async (n) => {
        const at = obj(await readJson(join(dir, n), log)).fetchedAt
        return { n, at: typeof at === 'string' ? at : '' }
      })
    )
    return dated.filter((d) => d.at).sort((a, b) => a.at.localeCompare(b.at)).at(-1)?.n
  }
  const cc = await newest((n) => n.endsWith('-cc.json'))
  if (cc) {
    const models = list(obj(obj(obj(await readJson(join(dir, cc), log)).catalog).config).models)
    return main(models)
  }
  const published = await newest((n) => n.startsWith('published-') && n !== 'published-floor.json')
  if (!published) return []
  const doc = obj(obj(await readJson(join(dir, published), log)).document)
  return main(list(obj(list(obj(obj(doc.surfaces).cc).model_selector_config)[0]).models))
}

function main(models: unknown[]): string[] {
  return models.map(obj).filter((m) => m.section === 'main' && typeof m.id === 'string' && m.id).map((m) => m.id as string)
}

/** R-PROV-20: the models the local CLI itself offers, read from its own cache; nothing is hardcoded, so an unreadable cache means an empty list (the box still takes typed names). */
export function cliModels(dialect: CliDialect, env: NodeJS.ProcessEnv, log: (m: string) => void = console.warn, home: string = homedir()): Promise<string[]> {
  return dialect === 'codex' ? codexModels(env, log, home) : claudeModels(env, log, home)
}
