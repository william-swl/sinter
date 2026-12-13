import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A stand-in for `soffice`: a shell script that records its arguments and then
 * copies `pdf` to the requested output, exits non-zero, or hangs.
 */
export async function fakeSoffice(mode: { copy: string } | { exit: number } | { hang: true }): Promise<{ path: string; log: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'fake-soffice-'))
  const path = join(dir, 'soffice')
  const log = join(dir, 'args.log')
  const body =
    'copy' in mode
      ? `out=""; prev=""; for a in "$@"; do [ "$prev" = "--outdir" ] && out="$a"; prev="$a"; done\ncp "${mode.copy}" "$out/input.pdf"`
      : 'exit' in mode
        ? `exit ${mode.exit}`
        : 'sleep 30'
  await writeFile(path, `#!/bin/sh\necho "$@" > "${log}"\n${body}\n`)
  await chmod(path, 0o755)
  return { path, log }
}
