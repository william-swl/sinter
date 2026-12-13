import { sha256 } from '../fs/internal-writes'
import { cacheIdFor } from '../ingest/cache'
import { patchJudgement } from '../sources/judgements'
import { basename, join } from 'node:path'
import { readdir, unlink, rename } from 'node:fs/promises'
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

export class Downloads {
  constructor(private services: AppServices) {}
  async save(root: string, name: string, content: Buffer, origin?: string) {
    const ws = this.services.workspace(root)
    // Another writer may take the chosen name first; try the next free one a few times, then give up.
    for (let attempt = 1; ; attempt++) {
      const path = await uniqueRawName(root, basename(name))
      try {
        await ws.writer.commit([{ path, content, expected: null }], { actor: 'user', reason: 'browser ingest' })
        // R-ING-23: where the page came from, for the source ledger (same record the link fetch makes).
        if (origin) await patchJudgement(ws.writer, root, cacheIdFor(sha256(content)), { origin_url: origin })
        if (ws === this.services.manager.current) this.services.learning().ingest(path)
        return
      } catch (e) {
        if (!(e instanceof VersionConflict) || attempt >= MAX_SAVE_ATTEMPTS) throw e
      }
    }
  }
  async resume(root: string) {
    const dir = join(root, '.workbench')
    for (const name of await readdir(dir)) {
      if (!/^download-[a-f0-9-]{36}-/.test(name) || name.endsWith('.part')) continue
      await this.finish(root, join(dir, name)).catch(() =>
        this.services.manager.current?.logger.log('error.caught', { where: 'download.resume', name })
      )
    }
  }
  private async finish(root: string, path: string) {
    if (this.services.manager.current?.root !== root) return
    const bytes = await readFile(path)
    await this.save(root, pendingName(basename(path)), bytes)
    await unlink(path)
  }
  accept(item: DownloadItem, root: string, enabled: boolean, notify: (ok: boolean) => void) {
    const route = routeDownload(root, enabled, item.getFilename())
    if (!route) return
    item.setSavePath(route.temp)
    item.once('done', (_, state) => {
      if (state !== 'completed') {
        void unlink(route.temp).catch(() => {})
        notify(false)
        return
      }
      void rename(route.temp, route.pending)
        .then(() => this.finish(root, route.pending))
        .then(
          () => notify(true),
          () => notify(false)
        )
    })
  }
}
