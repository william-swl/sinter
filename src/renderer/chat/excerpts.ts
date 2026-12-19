// Replace both maps so late reads cannot repopulate the cache of a different workspace.
export let citationExcerpts = new Map<string, string>()
export let pickerExcerpts = new Map<string, string>()

/** Passages being read right now, by cache key: a second chip for the same one waits for the first request. Replaced with the caches, so a read of another workspace is never joined. */
export let inflight = new Map<string, Promise<string>>()

export function clearCitationExcerptCache() {
  inflight = new Map()
  citationExcerpts = new Map()
  pickerExcerpts = new Map()
}
