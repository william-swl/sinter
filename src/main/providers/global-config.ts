import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import { parse, stringify } from 'yaml'
import { GlobalConfigSchema, type GlobalConfig } from '../../shared/schema'
import { DEFAULT_GLOBAL, DEFAULT_PROVIDERS_YAML } from '../workspace/config'

export const defaultProvidersPath = () => join(homedir(), '.workbench', 'providers.yaml')

export interface LoadedGlobal {
  config: GlobalConfig
  errors: string[]
}

/** R-PROV-17: the providers and default routing shared by every project. API keys are never in this file. */
export class GlobalProviders {
  constructor(readonly path: string = defaultProvidersPath()) {}

  /** Reads the file, creating it from the defaults on first use; a damaged file falls back to the defaults and is reported. */
  async load(): Promise<LoadedGlobal> {
    let text: string
    try {
      text = await readFile(this.path, 'utf-8')
    } catch {
      await mkdir(dirname(this.path), { recursive: true })
      await writeFileAtomic(this.path, DEFAULT_PROVIDERS_YAML)
      return { config: DEFAULT_GLOBAL, errors: [] }
    }
    try {
      const result = GlobalConfigSchema.safeParse(parse(text) ?? {})
      if (result.success) return { config: result.data, errors: [] }
      return { config: DEFAULT_GLOBAL, errors: result.error.issues.map((i) => `providers.yaml: ${i.path.join('.') || '(root)'}: ${i.message}`) }
    } catch (e) {
      return { config: DEFAULT_GLOBAL, errors: [`providers.yaml: invalid YAML (${(e as Error).message.split('\n')[0]})`] }
    }
  }

  async save(config: GlobalConfig): Promise<void> {
    const valid = GlobalConfigSchema.parse(config)
    await mkdir(dirname(this.path), { recursive: true })
    await writeFileAtomic(this.path, stringify(valid))
  }
}
