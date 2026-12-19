import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import { readOptional } from '../fs/read'

/** The part of Electron's `safeStorage` the key store needs (the system keychain on macOS). */
export interface Cipher {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

export class KeyStoreError extends Error {
  constructor(readonly kind: 'unavailable' | 'empty' | 'damaged') {
    super(
      kind === 'unavailable'
        ? 'Secure storage is not available, so the key was not saved'
        : kind === 'damaged'
          ? 'The saved key file is damaged or unreadable, so nothing was changed. Fix or delete keys.json and try again'
          : 'The API key is empty'
    )
    this.name = 'KeyStoreError'
  }
}

interface KeyFile {
  version: 1
  keys: Record<string, string>
}

/**
 * R-PROV-18: API keys saved in Settings. Each key is encrypted with the system keychain before it touches the disk,
 * lives outside every project folder, and only the main process can read it back. There is no plain-text fallback.
 */
export class KeyStore {
  constructor(
    private readonly path: string,
    private readonly cipher: Cipher
  ) {}

  get available(): boolean {
    return this.cipher.isEncryptionAvailable()
  }

  private async read(): Promise<KeyFile> {
    // Only "no file yet" is an empty store; a damaged file must never be rewritten as empty, which would drop every other key.
    try {
      const text = await readOptional(this.path)
      if (text === null) return { version: 1, keys: {} }
      const data = JSON.parse(text) as Partial<KeyFile> | null
      if (!data || typeof data !== 'object' || Array.isArray(data) || (data.keys !== undefined && Array.isArray(data.keys)) || (data.keys !== undefined && (typeof data.keys !== 'object' || data.keys === null))) throw new Error('bad shape')
      return { version: 1, keys: data.keys ?? {} }
    } catch {
      throw new KeyStoreError('damaged')
    }
  }

  private async write(file: KeyFile): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true })
    await writeFileAtomic(this.path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
  }

  /** Changes run one after another: each reads the file the previous one wrote, so two quick saves cannot overwrite each other. */
  private chain: Promise<unknown> = Promise.resolve()
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.chain.then(job, job)
    this.chain = run.catch(() => undefined)
    return run
  }

  /** Saves a key and returns a function that puts the previous state of this one key back, for a caller whose next step fails. */
  async set(id: string, key: string): Promise<() => Promise<void>> {
    const value = key.trim()
    if (!value) throw new KeyStoreError('empty')
    if (!this.available) throw new KeyStoreError('unavailable')
    let previous: string | undefined
    await this.serial(async () => {
      const file = await this.read()
      previous = file.keys[id]
      file.keys[id] = this.cipher.encryptString(value).toString('base64')
      await this.write(file)
    })
    return () =>
      this.serial(async () => {
        const file = await this.read()
        if (previous === undefined) delete file.keys[id]
        else file.keys[id] = previous
        await this.write(file)
      })
  }

  /** Main process only: the plain key, or undefined when none is saved or it cannot be decrypted. */
  async get(id: string): Promise<string | undefined> {
    const encrypted = await this.read().then((f) => f.keys[id], () => undefined)
    if (!encrypted) return undefined
    try {
      return this.cipher.decryptString(Buffer.from(encrypted, 'base64'))
    } catch {
      return undefined
    }
  }

  /** The last four characters, for showing "saved · ends …c4Zq" without exposing the key. */
  async tail(id: string): Promise<string | undefined> {
    return (await this.get(id))?.slice(-4)
  }

  async remove(id: string): Promise<void> {
    await this.serial(async () => {
      const file = await this.read()
      if (!(id in file.keys)) return
      delete file.keys[id]
      await this.write(file)
    })
  }
}
