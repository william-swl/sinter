import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import { parse, stringify } from 'yaml'
import { GlobalConfigSchema, type GlobalConfig } from '../../shared/schema'
import type { DetectedCli } from '../../shared/settings'
import { DEFAULT_GLOBAL, DEFAULT_PROVIDERS_YAML, providersYamlFor } from '../workspace/config'

export const defaultProvidersPath = () => join(homedir(), '.workbench', 'providers.yaml')

export interface LoadedGlobal {
  config: GlobalConfig
  errors: string[]
}

/** R-PROV-17: the providers and default routing shared by every project. API keys are never in this file. */
export class GlobalProviders {
  /** True while the last load failed to read an existing file: saving then would overwrite it with defaults. */
  private unreadable = false

  /** `detect` is asked once, when the file does not exist yet, so the first routing follows the tools that are really installed (R-PROV-27); without it the file starts from the built-in defaults. */
  constructor(
    readonly path: string = defaultProvidersPath(),
    private readonly detect?: () => Promise<DetectedCli[]>
  ) {}

  /** Reads the file, creating it from the defaults on first use; a damaged file falls back to the defaults and is reported. */
  async load(): Promise<LoadedGlobal> {
    let text: string
    try {
      text = await readFile(this.path, 'utf-8')
      this.unreadable = false
    } catch (e) {
      // Only a missing file is created; a file that exists but cannot be read right now is left exactly as it is.
      const code = (e as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') {
        this.unreadable = true
        return { config: DEFAULT_GLOBAL, errors: [`providers.yaml: cannot be read (${code ?? (e as Error).message})`] }
      }
      this.unreadable = false
      await mkdir(dirname(this.path), { recursive: true })
      const yaml = this.detect ? providersYamlFor(await this.detect().catch(() => [])) : DEFAULT_PROVIDERS_YAML
      await writeFileAtomic(this.path, yaml)
      return { config: GlobalConfigSchema.parse(parse(yaml)), errors: [] }
    }
    try {
      const result = GlobalConfigSchema.safeParse(parse(text) ?? {})
      if (result.success) return { config: result.data, errors: [] }
      // A file that does not parse is the person's to fix: it is not overwritten with the defaults.
      this.unreadable = true
      return { config: DEFAULT_GLOBAL, errors: result.error.issues.map((i) => `providers.yaml: ${i.path.join('.') || '(root)'}: ${i.message}`) }
    } catch (e) {
      this.unreadable = true
      return { config: DEFAULT_GLOBAL, errors: [`providers.yaml: invalid YAML (${(e as Error).message.split('\n')[0]})`] }
    }
  }

  /** Changes run one after another: each reads the file the previous one wrote, so two quick changes cannot overwrite each other. */
  private chain: Promise<unknown> = Promise.resolve()
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.chain.then(job, job)
    this.chain = run.catch(() => undefined)
    return run
  }

  private async write(config: GlobalConfig): Promise<void> {
    if (this.unreadable) throw new Error('providers.yaml could not be read, so it was not overwritten; fix the file and try again')
    const valid = GlobalConfigSchema.parse(config)
    await mkdir(dirname(this.path), { recursive: true })
    await writeFileAtomic(this.path, stringify(valid))
  }

  async save(config: GlobalConfig): Promise<void> {
    await this.serial(() => this.write(config))
  }

  /** Reads the file as it is now, lets `change` make the new settings from it, and writes them: nothing can come in between. */
  async update(change: (current: GlobalConfig) => GlobalConfig): Promise<void> {
    await this.serial(async () => {
      const { config } = await this.load()
      await this.write(change(config))
    })
  }
}
