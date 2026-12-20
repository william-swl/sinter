import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import { z } from 'zod'

export const defaultCatalogPath = () => join(homedir(), '.workbench', 'model-catalog.json')

const ModelSchema = z.object({
  id: z.string().min(1),
  familyHint: z.string().optional(),
  supportsVision: z.boolean().optional(),
  supportsCache: z.boolean().optional()
})
const EntrySchema = z.object({ fetchedAt: z.string(), source: z.enum(['http', 'cli']), models: z.array(ModelSchema) })
const CatalogSchema = z.record(z.string(), EntrySchema)
export type CatalogModel = z.infer<typeof ModelSchema>
export type CatalogEntry = z.infer<typeof EntrySchema>
export type Catalog = z.infer<typeof CatalogSchema>

/**
 * R-PROV-23: the model lists last fetched from each provider, kept beside providers.yaml so that Settings opens with them at once and offline.
 * Only model ids and capability hints are stored: never a key or an address.
 */
export class ModelCatalog {
  constructor(
    readonly path: string = defaultCatalogPath(),
    private readonly log: (message: string) => void = console.warn
  ) {}

  /** A missing file is an empty catalog; a damaged or temporarily unreadable one is reported and also reads as empty. */
  async read(): Promise<Catalog> {
    try {
      return await this.load()
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      this.log(`model catalog: ${code ? `cannot read ${this.path} (${code})` : `${this.path} is damaged`}`)
      return {}
    }
  }

  private async load(): Promise<Catalog> {
    let text: string
    try {
      text = await readFile(this.path, 'utf-8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw e
    }
    return CatalogSchema.parse(JSON.parse(text))
  }

  /** Changes run one after another so two refreshes cannot overwrite each other. */
  private chain: Promise<unknown> = Promise.resolve()

  private update(change: (current: Catalog) => Catalog, guard?: () => boolean): Promise<Catalog | null> {
    const job = async () => {
      let current: Catalog
      try {
        current = await this.load()
      } catch (e) {
        // This is a cache that can be fetched again, so a damaged file is replaced; a file that is only unreadable right now is left for the next try.
        if ((e as NodeJS.ErrnoException).code) throw e
        this.log(`model catalog: ${this.path} is damaged and is replaced`)
        current = {}
      }
      // R-PROV-23: checked again here, in the queue, so an answer that waited behind others is dropped if its provider changed meanwhile.
      if (guard && !guard()) return null
      const next = change(current)
      await mkdir(dirname(this.path), { recursive: true })
      await writeFileAtomic(this.path, JSON.stringify(next, null, 2))
      return next
    }
    const run = this.chain.then(job, job)
    this.chain = run.catch(() => undefined)
    return run
  }

  /** Ids are de-duplicated and sorted; `models` keeps the capability hints of the first occurrence. */
  set(providerId: string, source: CatalogEntry['source'], models: CatalogModel[], now = new Date(), guard?: () => boolean): Promise<CatalogEntry | null> {
    const first = new Map<string, CatalogModel>()
    for (const m of models) if (m.id && !first.has(m.id)) first.set(m.id, m)
    const unique = [...first.values()].sort((a, b) => a.id.localeCompare(b.id))
    const entry: CatalogEntry = { fetchedAt: now.toISOString(), source, models: unique }
    return this.update((c) => ({ ...c, [providerId]: entry }), guard).then((done) => (done ? entry : null))
  }

  remove(providerId: string): Promise<void> {
    return this.update((c) => Object.fromEntries(Object.entries(c).filter(([id]) => id !== providerId))).then(() => undefined)
  }
}
