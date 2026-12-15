import { SEARCH_ENGINES, type SearchEngine } from '../../shared/address'

const KEY = 'sinter.searchEngine'

/** The search engine the address box uses for words; Google until the person picks another in Settings. */
export function getSearchEngine(): SearchEngine {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved && saved in SEARCH_ENGINES) return saved as SearchEngine
  } catch {
    // Storage is only a convenience; the default still works.
  }
  return 'google'
}

export function setSearchEngine(engine: SearchEngine): void {
  try {
    localStorage.setItem(KEY, engine)
  } catch {
    // The choice then lasts only until the app closes.
  }
}
