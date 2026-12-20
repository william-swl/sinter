import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** R-ING-21: how a LibreOffice conversion can fail. `mapping` is raised later, when page counts disagree. */
export type RenderCause = 'unavailable' | 'timeout' | 'mapping' | 'failed'

export class RenderError extends Error {
  constructor(
    readonly cause: RenderCause,
    message: string
  ) {
    super(message)
    this.name = 'RenderError'
  }
}

export const RENDER_TIMEOUT_MS = 90_000
const MAC_APP = '/Applications/LibreOffice.app/Contents/MacOS/soffice'

async function runnable(path: string): Promise<boolean> {
  return access(path, constants.X_OK).then(
    () => true,
    () => false
  )
}

/** R-ING-21: where LibreOffice usually lives on Windows, under Program Files (and its 32-bit twin). */
function windowsInstalls(env: NodeJS.ProcessEnv): string[] {
  return [env.ProgramFiles ?? 'C:\\Program Files', env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'].map((dir) => join(dir, 'LibreOffice', 'program', 'soffice.exe'))
}

/**
 * R-ING-21: `SINTER_SOFFICE`, then the macOS app bundle (Mac) or the Program Files install (Windows), then `soffice` on PATH
 * (`soffice.exe` on Windows; PATH entries are split by the platform's own separator). Null when none is executable.
 */
export async function findSoffice(env: NodeJS.ProcessEnv = process.env, bundle = MAC_APP, platform: NodeJS.Platform = process.platform): Promise<string | null> {
  const win = platform === 'win32'
  const pathValue = env.PATH ?? env.Path ?? ''
  const dirs = pathValue.split(win ? ';' : ':').filter(Boolean)
  const candidates = [env.SINTER_SOFFICE, win ? undefined : bundle, ...(win ? windowsInstalls(env) : []), ...dirs.map((dir) => join(dir, win ? 'soffice.exe' : 'soffice'))]
  for (const candidate of candidates) if (candidate && (await runnable(candidate))) return candidate
  return null
}

/** Only what the converter needs; on Windows it also needs the system folders to start at all. */
function childEnv(source: NodeJS.ProcessEnv, work: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: source.PATH ?? source.Path ?? '', HOME: work, LANG: 'en_US.UTF-8' }
  if (process.platform === 'win32') for (const key of ['SystemRoot', 'TEMP', 'TMP', 'APPDATA']) if (source[key]) env[key] = source[key]
  return env
}

/**
 * R-ING-21: convert a PPTX to PDF with a headless LibreOffice that cannot see the user's profile or the project.
 * The input, a throw-away user profile and the output live in one private temp directory that is always removed.
 */
export async function renderPptxToPdf(bytes: Buffer, options: { soffice: string | null; timeoutMs?: number; env?: NodeJS.ProcessEnv; signal?: AbortSignal }): Promise<Buffer> {
  options.signal?.throwIfAborted()
  if (!options.soffice) throw new RenderError('unavailable', 'LibreOffice was not found')
  const work = await mkdtemp(join(tmpdir(), 'sinter-soffice-'))
  let exited: Promise<void> = Promise.resolve()
  try {
    const input = join(work, 'input.pptx')
    await writeFile(input, bytes, { mode: 0o600 })
    const args = [`-env:UserInstallation=${pathToFileURL(join(work, 'profile'))}`, '--headless', '--norestore', '--nolockcheck', '--convert-to', 'pdf', '--outdir', work, input]
    await new Promise<void>((resolve, reject) => {
      const child = spawn(options.soffice!, args, { cwd: work, env: childEnv(options.env ?? process.env, work), stdio: 'ignore', detached: true })
      exited = new Promise<void>((done) => (child.once('close', () => done()), child.once('error', () => done())))
      // soffice starts soffice.bin; signal the whole group so no renderer outlives a timeout or a cancel.
      const kill = () => {
        // A process that never started has no id to signal.
        if (typeof child.pid !== 'number' || child.pid <= 0) return
        if (process.platform === 'win32') {
          // No process groups on Windows: the tree is ended by the system tool.
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on('error', () => child.kill())
          return
        }
        try {
          process.kill(-child.pid!, 'SIGKILL')
        } catch {
          child.kill('SIGKILL')
        }
      }
      const onAbort = () => {
        clearTimeout(timer)
        kill()
        reject(new RenderError('failed', 'cancelled'))
      }
      options.signal?.addEventListener('abort', onAbort, { once: true })
      const timer = setTimeout(() => {
        options.signal?.removeEventListener('abort', onAbort)
        kill()
        reject(new RenderError('timeout', `LibreOffice did not finish within ${Math.round((options.timeoutMs ?? RENDER_TIMEOUT_MS) / 1000)} seconds`))
      }, options.timeoutMs ?? RENDER_TIMEOUT_MS)
      // A cancel that arrived while the input was being written has no event left to deliver.
      if (options.signal?.aborted) onAbort()
      child.on('error', (e) => {
        options.signal?.removeEventListener('abort', onAbort)
        clearTimeout(timer)
        reject(new RenderError('failed', e.message))
      })
      child.on('exit', (code) => {
        options.signal?.removeEventListener('abort', onAbort)
        clearTimeout(timer)
        if (code === 0) resolve()
        else reject(new RenderError('failed', `LibreOffice exited with code ${code}`))
      })
    })
    try {
      return await readFile(join(work, 'input.pdf'))
    } catch {
      throw new RenderError('failed', 'LibreOffice produced no PDF')
    }
  } finally {
    // The folder is removed once the renderer has really stopped (a short wait at most), not while it is still writing into it.
    let wait: NodeJS.Timeout | undefined
    await Promise.race([exited, new Promise((r) => (wait = setTimeout(r, 3000)))])
    clearTimeout(wait)
    // A folder that cannot be removed now must not replace the conversion's own result or error.
    await rm(work, { recursive: true, force: true }).catch(() => undefined)
  }
}
