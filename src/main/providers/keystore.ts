import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import writeFileAtomic from 'write-file-atomic'

/** The part of Electron's `safeStorage` the key store needs (the system keychain on macOS). */
export interface Cipher {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

export class KeyStoreError extends Error {
  constructor(readonly kind: 'unavailable' | 'empty') {
    super(kind === 'unavailable' ? 'Secure storage is not available, so the key was not saved' : 'The API key is empty')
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
    try {
      const data = JSON.parse(await readFile(this.path, 'utf-8')) as Partial<KeyFile>
      return { version: 1, keys: data.keys && typeof data.keys === 'object' ? data.keys : {} }
    } catch {
      return { version: 1, keys: {} }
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

  async set(id: string, key: string): Promise<void> {
    const value = key.trim()
    if (!value) throw new KeyStoreError('empty')
    if (!this.available) throw new KeyStoreError('unavailable')
    await this.serial(async () => {
      const file = await this.read()
      file.keys[id] = this.cipher.encryptString(value).toString('base64')
      await this.write(file)
    })
  }

  /** Main process only: the plain key, or undefined when none is saved or it cannot be decrypted. */
  async get(id: string): Promise<string | undefined> {
    const encrypted = (await this.read()).keys[id]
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
