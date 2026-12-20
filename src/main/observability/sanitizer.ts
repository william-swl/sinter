/** R-OBS-03 / R-OBS-04: recursive redaction applied to every log payload before it touches disk. */

export const REDACTED = '[REDACTED]'

const EXACT_KEYS = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key', 'x-goog-api-key', 'api_key', 'api-key', 'apikey'])
const KEY_FRAGMENTS = ['token', 'secret', 'password', 'private_key', 'privatekey']

const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{16,}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /AIza[0-9A-Za-z_-]{35}/g,
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /(?<=\/\/)[^\s/:@]+:[^\s/@]+(?=@)/g,
  /data:image\/[A-Za-z0-9.+-]+;base64,[A-Za-z0-9+/=]{64,}/g,
  /\/[^\s"']*sinter-images-[^\s"']*/g
]

function isSensitiveKey(key: string): boolean {
  const k = key.toLowerCase()
  return EXACT_KEYS.has(k) || KEY_FRAGMENTS.some((f) => k.includes(f))
}

export function redactString(value: string): string {
  return SECRET_PATTERNS.reduce((s, re) => s.replace(re, REDACTED), value)
}

export const CIRCULAR = '[Circular]'

/** Under a sensitive key every text is hidden, however deep: a whole object or list can hold the secret. */
function mask(value: unknown, depth = 0): unknown {
  if (typeof value === 'string' || depth > 8) return REDACTED
  if (Array.isArray(value)) return value.map((v) => mask(v, depth + 1))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mask(v, depth + 1)]))
  return value
}

export function sanitize(value: unknown, ancestors: WeakSet<object> = new WeakSet()): unknown {
  if (typeof value === 'string') return redactString(value)
  if (value && typeof value === 'object' && ancestors.has(value)) return CIRCULAR
  if (Array.isArray(value)) {
    ancestors.add(value)
    const out = value.map((v) => sanitize(v, ancestors))
    ancestors.delete(value)
    return out
  }
  if (value && typeof value === 'object') {
    if (value instanceof Error) return { name: value.name, message: redactString(value.message), stack: value.stack && redactString(value.stack) }
    let record = value as Record<string, unknown>
    // R-OBS-04: image payloads never reach disk, even when full prompts are logged.
    if (record.type === 'image' && (typeof record.dataBase64 === 'string' || typeof record.data === 'string')) {
      record = {
        ...record,
        ...(typeof record.dataBase64 === 'string' ? { dataBase64: REDACTED } : {}),
        ...(typeof record.data === 'string' ? { data: REDACTED } : {})
      }
    }
    if (record.type === 'image_url' && record.image_url && typeof record.image_url === 'object') {
      record = { ...record, image_url: { ...(record.image_url as Record<string, unknown>), url: REDACTED } }
    }
    ancestors.add(value)
    const out = Object.fromEntries(
      Object.entries(record).map(([k, v]) => [k, isSensitiveKey(k) ? mask(v) : sanitize(v, ancestors)])
    )
    ancestors.delete(value)
    return out
  }
  return value
}
