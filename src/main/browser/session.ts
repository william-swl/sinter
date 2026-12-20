import { sha256 } from '../fs/internal-writes'
import { cacheIdFor } from '../ingest/cache'
import { patchJudgement } from '../sources/judgements'
import { basename, join } from 'node:path'
import { readdir, unlink, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { AppServices } from '../services'
import type { DownloadItem } from 'electron'
import { uniqueRawName } from '../ingest/pipeline'
import { VersionConflict } from '../fs/writer'
import { readFile } from 'node:fs/promises'

export function routeDownload(root: string | undefined, enabled: boolean, name: string) {
  if (!enabled || !root) return null
  const safe = basename(name).replace(/^[.]+/, '').replaceAll('..', '_').slice(-150) || 'document'
  const pending = join(root, '.workbench', 'download-' + randomUUID() + '-' + safe)
  return { root, pending, temp: pending + '.part' }
}
export const MAX_SAVE_ATTEMPTS = 5

/** `download-<uuid>-<name>` → `<name>`. */
export const pendingName = (file: string): string => file.replace(/^download-[a-f0-9-]{36}-/, '')

/** The sidecar that remembers where a pending download came from, so a restart still records it. */
const originFile = (pending: string) => pending + '.origin'

export class Downloads {
  /** Partial files of downloads running right now; the start-up sweep must not touch them. */
  private readonly active = new Set<string>()
  constructor(private services: AppServices) {}
  async save(root: string, name: string, content: Buffer, origin?: string) {
    const ws = this.services.workspace(root)
    // Another writer may take the chosen name first; try the next free one a few times, then give up.
    for (let attempt = 1; ; attempt++) {
      const path = await uniqueRawName(root, basename(name))
      try {
        await ws.writer.commit([{ path, content, expected: null }], { actor: 'user', reason: 'browser ingest' })
        // R-ING-23: where the page came from, for the source ledger (same record the link fetch makes).
        // The file is already saved: a ledger that cannot take the note must not make the download be saved again under another name.
        if (origin) await patchJudgement(ws.writer, root, cacheIdFor(sha256(content)), { origin_url: origin }).catch((e) => ws.logger.log('error.caught', { where: 'download.origin', error: e as Error }))
        if (ws === this.services.manager.current) this.services.learning().ingest(path)
        return path
      } catch (e) {
        if (!(e instanceof VersionConflict) || attempt >= MAX_SAVE_ATTEMPTS) throw e
      }
    }
  }
  async resume(root: string) {
    const dir = join(root, '.workbench')
    // A workspace with no .workbench folder yet has nothing to resume.
    const names = await readdir(dir).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return [] as string[]
      throw e
    })
    for (const name of names) {
      if (!/^download-[a-f0-9-]{36}-/.test(name) || name.endsWith('.origin')) continue
      const path = join(dir, name)
      if (name.endsWith('.part')) {
        // A download the last run never completed: nothing in it can be trusted.
        if (!this.active.has(path)) await Promise.all([unlink(path), unlink(originFile(path.slice(0, -5)))].map((p) => p.catch(() => {})))
        continue
      }
      await this.finish(root, join(dir, name)).catch(() =>
        this.services.manager.current?.logger.log('error.caught', { where: 'download.resume', name })
      )
    }
  }
  /** Pending files being saved right now: the start-up scan and a download that has just finished must not both take the same one. */
  private readonly finishing = new Set<string>()
  private async finish(root: string, path: string) {
    if (this.finishing.has(path)) return
    this.finishing.add(path)
    try {
      return await this.finishOnce(root, path)
    } finally {
      this.finishing.delete(path)
    }
  }
  private async finishOnce(root: string, path: string) {
    if (this.services.manager.current?.root !== root) return
    const bytes = await readFile(path)
    const origin = (await readFile(originFile(path), 'utf-8').catch(() => '')).trim() || undefined
    const saved = await this.save(root, pendingName(basename(path)), bytes, origin)
    await unlink(path)
    await unlink(originFile(path)).catch(() => {})
    return saved
  }
  accept(item: DownloadItem, root: string, enabled: boolean, notify: (ok: boolean, file?: string) => void) {
    const route = routeDownload(root, enabled, item.getFilename())
    if (!route) return
    item.setSavePath(route.temp)
    this.active.add(route.temp)
    const origin = item.getURL()
    const remembered = /^https?:/i.test(origin) ? writeFile(originFile(route.pending), origin, 'utf-8').catch(() => {}) : Promise.resolve()
    item.once('done', (_, state) => {
      this.active.delete(route.temp)
      if (state !== 'completed') {
        void unlink(route.temp).catch(() => {})
        void remembered.then(() => unlink(originFile(route.pending))).catch(() => {})
        notify(false)
        return
      }
      // The note of where it came from is on disk before the file is picked up: a fast download must not be saved without it.
      void remembered
        .then(() => rename(route.temp, route.pending))
        .then(() => this.finish(root, route.pending))
        .then(
          // Nothing saved (the workspace changed, or the start-up scan holds this file) is no success to announce.
          (file) => void (file && notify(true, file)),
          () => notify(false)
        )
    })
  }
}
