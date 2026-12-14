// @vitest-environment node
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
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
  it('[R-ING-21] on Windows PATH is split at semicolons and soffice.exe is looked for, also under Program Files', async () => {
    const { dir, cleanup } = await tempDir()
    try {
      const none = join(dir, 'no-such-bundle')
      const a = join(dir, 'a')
      const b = join(dir, 'b')
      const program = join(dir, 'pf', 'LibreOffice', 'program')
      await mkdir(a, { recursive: true })
      await mkdir(b, { recursive: true })
      await mkdir(program, { recursive: true })
      await writeFile(join(b, 'soffice.exe'), '#!/bin/sh\n', { mode: 0o755 })
      await writeFile(join(a, 'soffice'), '#!/bin/sh\n', { mode: 0o755 })
      // `a;b` is one entry for a Unix split (':'), two for Windows; only b has soffice.exe.
      expect(await findSoffice({ PATH: `${a};${b}` }, none, 'win32')).toBe(join(b, 'soffice.exe'))
      expect(await findSoffice({ PATH: `${a};${b}` }, none, 'linux')).toBeNull()
      await writeFile(join(program, 'soffice.exe'), '#!/bin/sh\n', { mode: 0o755 })
      expect(await findSoffice({ PATH: '', ProgramFiles: join(dir, 'pf') }, none, 'win32')).toBe(join(program, 'soffice.exe'))
      // The Mac bundle is not a Windows place.
      const bundle = await fakeSoffice({ exit: 0 })
      expect(await findSoffice({ PATH: '' }, bundle.path, 'win32')).toBeNull()
      expect(await findSoffice({ PATH: '' }, bundle.path, 'darwin')).toBe(bundle.path)
    } finally {
      await cleanup()
    }
  })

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

  it('[R-ING-21] runs soffice with the PATH of the environment it was given, and a cancel kills it at once', async () => {
    const { dir, cleanup } = await tempDir()
    try {
      const seen = join(dir, 'path.txt')
      const probe = join(dir, 'soffice')
      await writeFile(probe, `#!/bin/sh\necho "$PATH" > "${seen}"\nexit 1\n`, { mode: 0o755 })
      await expect(renderPptxToPdf(Buffer.from('x'), { soffice: probe, env: { PATH: '/opt/homebrew/bin:/usr/bin' } })).rejects.toBeInstanceOf(RenderError)
      expect((await readFile(seen, 'utf-8')).trim()).toBe('/opt/homebrew/bin:/usr/bin')
      const hung = await fakeSoffice({ hang: true })
      const ctrl = new AbortController()
      const run = renderPptxToPdf(Buffer.from('x'), { soffice: hung.path, timeoutMs: 20_000, signal: ctrl.signal })
      // Cancel once the fake LibreOffice is really running (it records its arguments first).
      const waitUp = async () => {
        while (!(await exists(hung.log))) await new Promise((r) => setTimeout(r, 20))
        ctrl.abort()
      }
      void waitUp()
      const started = Date.now()
      await expect(run).rejects.toMatchObject({ message: 'cancelled' })
      expect(Date.now() - started).toBeLessThan(3000)
      expect(await exists(await workDir(hung.log))).toBe(false)
      await expect(renderPptxToPdf(Buffer.from('x'), { soffice: hung.path, signal: AbortSignal.abort() })).rejects.toThrow()
      // Aborted a moment after the call began (while the temp files are written): still stops at once.
      const late = new AbortController()
      const started2 = Date.now()
      const lateRun = renderPptxToPdf(Buffer.from('x'), { soffice: hung.path, timeoutMs: 20_000, signal: late.signal })
      late.abort()
      await expect(lateRun).rejects.toMatchObject({ message: 'cancelled' })
      expect(Date.now() - started2).toBeLessThan(3000)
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
    const error = await renderPptxToPdf(Buffer.from('x'), { soffice: hung.path, timeoutMs: 2500 }).catch((e) => e)
    expect(error).toBeInstanceOf(RenderError)
    expect(error.cause).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(8000)
    for (const fake of [failing, silent, hung]) expect(await exists(await workDir(fake.log))).toBe(false)
  })
})
