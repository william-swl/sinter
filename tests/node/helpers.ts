import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export async function tempDir(prefix = 'sinter-test-'): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

export async function writeFiles(root: string, files: Record<string, string | Uint8Array>): Promise<void> {
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, rel)), { recursive: true })
    await writeFile(join(root, rel), content)
  }
}

export function conceptText(fm: Partial<Record<'id' | 'title' | 'parent_id' | 'status' | 'updated_at', string>> & { extra?: string }, body = '') {
  const { id = 'c_01', title = 'Title', parent_id = 'root', status = 'exploring', updated_at = '2026-12-12T00:00:00Z', extra = '' } = fm
  return `---\nid: ${id}\ntitle: ${JSON.stringify(title)}\nparent_id: ${parent_id}\nstatus: ${status}\nupdated_at: "${updated_at}"\n${extra}---\n${body}`
}

/** Poll until `check` passes or time out; for filesystem-watcher tests. */
export async function eventually(check: () => void | Promise<void>, timeoutMs = 8000): Promise<void> {
  const start = Date.now()
  for (;;) {
    try {
      await check()
      return
    } catch (e) {
      if (Date.now() - start > timeoutMs) throw e
      await new Promise((r) => setTimeout(r, 25))
    }
  }
}

import { ConfigSchema, TASK_TYPES, type TaskType } from '../../src/shared/schema'
import { ProviderRouter } from '../../src/main/providers/router'
import { ProviderError, type ModelProvider, type ModelRequest, type ModelResult } from '../../src/main/providers/types'

export type Script = (req: ModelRequest) => string | Promise<string>

/** A router whose every task is answered by a per-task script; records each request. */
export function fakeRouter(scripts: Partial<Record<TaskType, Script>>, execution: Record<string, unknown> = {}) {
  const calls: ModelRequest[] = []
  const provider: ModelProvider = {
    id: 'fake',
    type: 'cli',
    healthCheck: async () => ({ ok: true, detail: 'fake' }),
    async invoke(req, onChunk): Promise<ModelResult> {
      calls.push(req)
      const script = scripts[req.taskType]
      if (!script) throw new Error(`No script for ${req.taskType}`)
      const text = await new Promise<string>((resolve, reject) => {
        const abort = () => reject(new ProviderError('Request aborted', false))
        if (req.signal?.aborted) return abort()
        req.signal?.addEventListener('abort', abort, { once: true })
        Promise.resolve()
          .then(() => script(req))
          .then(resolve, reject)
          .finally(() => req.signal?.removeEventListener('abort', abort))
      })
      onChunk?.(text)
      return { text, usage: { ttftMs: 1, durationMs: 2, inputTokens: 10, outputTokens: 5, cacheReadTokens: 8, cacheCreationTokens: 0 } }
    }
  }
  const config = ConfigSchema.parse({
    providers: { fake: { type: 'cli', command: 'fake' } },
    routing: Object.fromEntries(TASK_TYPES.map((t) => [t, { provider: 'fake', model: `${t}-model` }])),
    execution: { max_retries: 0, ...execution }
  })
  const router = new ProviderRouter({ config, providers: new Map([['fake', provider]]), sleep: async () => {} })
  return { router, calls, config }
}

/** A minimal valid claim file. */
export function claimText(fm: Partial<Record<string, unknown>> = {}, body = '## Claim\n\nKnobs drive pairing.\n'): string {
  const all: Record<string, unknown> = {
    id: 'cl_01',
    title: 'Knobs drive pairing',
    status: 'hypothesis',
    related_concepts: [],
    related_raw: [],
    updated_at: '2026-12-13T00:00:00Z',
    ...fm
  }
  const yaml = Object.entries(all)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join('\n')
  return `---\n${yaml}\n---\n${body}`
}

/** Index one raw file by hand: the file, its cache and a single citable chunk. Returns the anchor. */
export async function indexRawFile(dir: string, file: string, passage: string, options: { title?: string; chunkId?: string } = {}): Promise<string> {
  const { mkdir, writeFile } = await import('node:fs/promises')
  const { sha256 } = await import('../../src/main/fs/internal-writes')
  const { cacheIdFor, cachePath } = await import('../../src/main/ingest/cache')
  const raw = Buffer.from(`# T\n\n${passage}\n`)
  const id = cacheIdFor(sha256(raw))
  const start = raw.toString().indexOf(passage)
  const chunkId = options.chunkId ?? 's1_chunk2'
  await mkdir(join(dir, 'raw'), { recursive: true })
  await writeFile(join(dir, file), raw)
  await mkdir(join(dir, cachePath(id)), { recursive: true })
  await writeFile(join(dir, cachePath(id, 'text.md')), raw.toString())
  await writeFile(
    join(dir, cachePath(id, 'meta.json')),
    JSON.stringify({
      id,
      source: file,
      aliases: [],
      sha256: sha256(raw),
      kind: 'text',
      mode: 'plain',
      title: options.title ?? 'T',
      sections: [],
      chunks: [{ id: chunkId, section_id: 's1', page: null, start, end: start + passage.length, kind: 'paragraph', fingerprint: sha256(passage).slice(0, 16) }],
      created_at: 't'
    })
  )
  return `[^${file}#${chunkId}]`
}
