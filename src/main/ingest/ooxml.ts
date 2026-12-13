import type { Readable } from 'node:stream'
import JSZip from 'jszip'

/** R-ING-16: an OOXML package may not expand to more than this many bytes when unpacked. */
export const MAX_OOXML_UNCOMPRESSED_BYTES = 200 * 1024 * 1024

/** R-ING-16: stream every entry and stop as soon as the real (not the declared) size passes the limit. */
async function countUncompressed(zip: JSZip, limit: number, label: string): Promise<void> {
  let total = 0
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue
    await new Promise<void>((resolve, reject) => {
      const stream = entry.nodeStream('nodebuffer') as unknown as Readable
      stream.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > limit) {
          stream.destroy()
          reject(new Error(`${label} is too large when unpacked`))
        }
      })
      stream.on('end', resolve)
      stream.on('error', reject)
    })
  }
}

/** R-ING-16: structural checks before any content is interpreted. Returns the opened package. */
export async function openOoxml(bytes: Buffer, options: { label: string; mainPart: string; maxUncompressedBytes?: number }): Promise<JSZip> {
  const { label, mainPart } = options
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new Error(`not a valid ${label} package (encrypted or damaged files are not supported)`)
  }
  for (const name of Object.keys(zip.files)) {
    if (name.startsWith('/') || name.split('/').includes('..') || name.includes('\\')) throw new Error(`${label} contains an unsafe path: ${name}`)
  }
  if (!zip.file(mainPart)) throw new Error(`not a valid ${label} package: ${mainPart} is missing`)
  await countUncompressed(zip, options.maxUncompressedBytes ?? MAX_OOXML_UNCOMPRESSED_BYTES, label)
  return zip
}
