// @vitest-environment node
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveCitations } from '../../../src/main/ingest/citations'
import { listMetas } from '../../../src/main/ingest/cache'
import { assembleContext } from '../../../src/main/learning/context'
import { fakeRouter } from '../helpers'

/**
 * Optional real-sample regression on the 16-page BERT paper: the long-document path keeps its two calls,
 * so the last page must still be retrievable and citable. Skipped when the acceptance project is absent.
 */
const PROJECT = process.env.SINTER_BERT_PROJECT ?? join(process.env.HOME ?? '', 'Documents/Sinter-Acceptance/2026-12-13-a3-latency/a3-fix-1/project')

describe.skipIf(!existsSync(join(PROJECT, '.workbench/raw_cache')))('BERT tail evidence', () => {
  it('[R-CTX-03] the last page is routed, injected and its anchor resolves', async () => {
    const [meta] = await listMetas(PROJECT)
    const lastPage = Math.max(...meta!.chunks.map((c) => c.page ?? 0))
    const tail = meta!.chunks.find((c) => c.page === lastPage)!
    const { router } = fakeRouter({ raw_router: () => JSON.stringify({ picks: [{ cache_id: meta!.id, chunk_id: tail.id }] }) })
    const { system, info } = await assembleContext(
      { root: PROJECT, router },
      { question: 'Does BERT really need such a large amount of pre-training, or do 500k steps already work?', relatedRaw: [meta!.source], parent: null }
    )
    expect(info.routed).toHaveLength(1)
    expect(info.routed[0]).toMatchObject({ chunkId: tail.id, page: lastPage, anchor: `[^${meta!.source}#${tail.id}]` })
    expect(system).toContain('Additional Ablation Studies')
    const [citation] = await resolveCitations(PROJECT, `Answer [^${meta!.source}#${tail.id}].`)
    expect(citation).toMatchObject({ chunkId: tail.id, page: lastPage, status: 'valid' })
  })

  it('[R-CTX-03] a term that only the last page uses selects it locally', async () => {
    const [meta] = await listMetas(PROJECT)
    const lastPage = Math.max(...meta!.chunks.map((c) => c.page ?? 0))
    const tail = meta!.chunks.find((c) => c.page === lastPage)!
    const { router, calls } = fakeRouter({
      raw_router: () => {
        throw new Error('the router must not be called')
      }
    })
    const { info } = await assembleContext({ root: PROJECT, router }, { question: '500k', relatedRaw: [], parent: null })
    expect(calls).toEqual([])
    expect(info.routed.map((r) => r.chunkId)).toEqual([tail.id])
  })
})
