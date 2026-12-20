/**
 * CommonMark inline code: a run of N backticks opens a span that the next run of exactly N backticks closes, so ``a ` b`` is one span.
 * Returns the line cut into pieces that alternate text, code, text, … (even indexes are text); a run that is never closed is plain text.
 */
export function splitInlineCode(line: string): string[] {
  const out: string[] = []
  let last = 0
  let i = 0
  const run = (from: number) => {
    let n = 0
    while (line[from + n] === '`') n++
    return n
  }
  while (i < line.length) {
    if (line[i] !== '`') {
      i++
      continue
    }
    const n = run(i)
    let close = -1
    for (let j = i + n; j < line.length; ) {
      if (line[j] !== '`') {
        j++
        continue
      }
      const m = run(j)
      if (m === n) {
        close = j
        break
      }
      j += m
    }
    if (close < 0) {
      i += n
      continue
    }
    out.push(line.slice(last, i), line.slice(i, close + n))
    last = i = close + n
  }
  out.push(line.slice(last))
  return out
}
