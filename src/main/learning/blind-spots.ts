/** R-CTX-06 */

export const BLIND_SPOT_OPEN = '<blind_spots>'
const BLOCK = /<blind_spots>([\s\S]*?)(?:<\/blind_spots>|$)/
export const MAX_BUBBLES = 3

export function parseBlindSpots(reply: string): { text: string; bubbles: string[] } {
  const m = BLOCK.exec(reply)
  if (!m) return { text: reply.trim(), bubbles: [] }
  const text = (reply.slice(0, m.index) + reply.slice(m.index + m[0].length)).trim()
  let bubbles: string[] = []
  try {
    const parsed = JSON.parse(m[1]!.trim())
    if (Array.isArray(parsed)) bubbles = parsed.filter((b): b is string => typeof b === 'string' && b.trim() !== '').map((b) => b.trim())
  } catch {
    bubbles = []
  }
  return { text, bubbles: bubbles.slice(0, MAX_BUBBLES) }
}

/** Streaming filter: forwards deltas until the blind-spot block starts. */
export class BlindSpotStreamFilter {
  private seen = ''
  private emitted = 0

  push(delta: string): string {
    this.seen += delta
    const cut = this.seen.indexOf(BLIND_SPOT_OPEN)
    // Hold back a possible partial "<blind_spots" at the end of the buffer.
    let safeEnd = cut >= 0 ? cut : this.seen.length
    if (cut < 0) {
      const lt = this.seen.lastIndexOf('<')
      if (lt >= 0 && BLIND_SPOT_OPEN.startsWith(this.seen.slice(lt))) safeEnd = lt
    }
    const out = this.seen.slice(this.emitted, Math.max(this.emitted, safeEnd))
    this.emitted = Math.max(this.emitted, safeEnd)
    return out
  }
}
