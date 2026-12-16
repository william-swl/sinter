// Replace both maps so late reads cannot repopulate the cache of a different workspace.
export let citationExcerpts = new Map<string, string>()
export let pickerExcerpts = new Map<string, string>()

export function clearCitationExcerptCache() {
  citationExcerpts = new Map()
  pickerExcerpts = new Map()
}
