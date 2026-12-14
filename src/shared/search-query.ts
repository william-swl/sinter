const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

/** R-DESK-17: whether a typed query is long enough to search the text — one character of Chinese, Japanese or Korean will do, other scripts need two. */
export function searchable(query: string): boolean {
  const q = query.trim()
  return q.length >= 2 || CJK.test(q)
}
