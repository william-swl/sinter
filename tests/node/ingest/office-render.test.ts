// @vitest-environment node
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findSoffice, renderPptxToPdf, RenderError } from '../../../src/main/ingest/office-render'
import { fakeSoffice } from '../../fixtures/fake-soffice'
import { makePdf, textPage } from '../../fixtures/make-pdf'
import { tempDir } from '../helpers'

/** The temp directory a fake soffice was asked to write into (its `--outdir`). */
const workDir = async (log: string) => /--outdir (\S+)/.exec(await readFile(log, 'utf-8'))![1]!
const exists = (path: string) => stat(path).then(() => true, () => false)

describe('LibreOffice rendering', () => {
  it('[R-ING-21] finds soffice from SINTER_SOFFICE, then PATH, and reports none when absent', async () => {
    const { dir, cleanup } = await tempDir()
    try {
      const none = join(dir, 'no-such-bundle')
      const fake = await fakeSoffice({ exit: 0 })
      expect(await findSoffice({ SINTER_SOFFICE: fake.path, PATH: '' }, none)).toBe(fake.path)
      expect(await findSoffice({ PATH: join(fake.path, '..') }, none)).toBe(fake.path)
      await writeFile(join(dir, 'soffice'), '#!/bin/sh\n', { mode: 0o644 })
      expect(await findSoffice({ SINTER_SOFFICE: join(dir, 'soffice'), PATH: dir }, none)).toBeNull()
    } finally {
      await cleanup()
    }
  })

  it('[R-ING-21] converts in an isolated profile and removes the temp directory', async () => {
    const { dir, cleanup } = await tempDir()
    try {
      const pdf = join(dir, 'out.pdf')
      await writeFile(pdf, makePdf([textPage('One')]))
      const fake = await fakeSoffice({ copy: pdf })
      const out = await renderPptxToPdf(Buffer.from('pptx'), { soffice: fake.path })
      expect(out.subarray(0, 5).toString()).toBe('%PDF-')
      const args = await readFile(fake.log, 'utf-8')
      expect(args).toMatch(/-env:UserInstallation=file:\/\/\S+\/profile/)
      expect(args).toContain('--headless')
      expect(args).toContain('--convert-to pdf')
      expect(await exists(await workDir(fake.log))).toBe(false)
    } finally {
      await cleanup()
    }
  })

  it('[R-ING-21] reports missing, failed and timed-out conversions with their cause and cleans up', async () => {
    await expect(renderPptxToPdf(Buffer.from('x'), { soffice: null })).rejects.toMatchObject({ cause: 'unavailable' })
    const failing = await fakeSoffice({ exit: 1 })
    await expect(renderPptxToPdf(Buffer.from('x'), { soffice: failing.path })).rejects.toMatchObject({ cause: 'failed', message: expect.stringContaining('code 1') })
    const silent = await fakeSoffice({ exit: 0 })
    await expect(renderPptxToPdf(Buffer.from('x'), { soffice: silent.path })).rejects.toMatchObject({ cause: 'failed', message: expect.stringContaining('no PDF') })
    const hung = await fakeSoffice({ hang: true })
    const started = Date.now()
    const error = await renderPptxToPdf(Buffer.from('x'), { soffice: hung.path, timeoutMs: 1000 }).catch((e) => e)
    expect(error).toBeInstanceOf(RenderError)
    expect(error.cause).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(5000)
    for (const fake of [failing, silent, hung]) expect(await exists(await workDir(fake.log))).toBe(false)
  })
})
