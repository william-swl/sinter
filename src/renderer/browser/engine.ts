import { create } from 'zustand'
import { SEARCH_ENGINES, type SearchEngine } from '../../shared/address'

const KEY = 'sinter.searchEngine'

/** The search engine the address box uses for words; Google until the person picks another in Settings. */
function getSearchEngine(): SearchEngine {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved && saved in SEARCH_ENGINES) return saved as SearchEngine
  } catch {
    // Storage is only a convenience; the default still works.
  }
  return 'google'
}

export const useSearchEngine = create<SearchEngine>(() => getSearchEngine())

export function setSearchEngine(engine: SearchEngine): void {
  useSearchEngine.setState(engine, true)
  try {
    localStorage.setItem(KEY, engine)
  } catch {
    // The choice then lasts only until the app closes.
  }
}
