import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import i18n, { currentLanguage, DEFAULT_LANGUAGE, LANGUAGE_STORAGE_KEY, readStoredLanguage, setLanguage } from '../../src/renderer/i18n'
import en from '../../src/renderer/i18n/locales/en.json'
import zh from '../../src/renderer/i18n/locales/zh.json'

function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? keys(v as object, `${prefix}${k}.`) : [`${prefix}${k}`]
  )
}

describe('i18n resources', () => {
  it('en and zh define exactly the same keys', () => {
    expect(keys(zh).sort()).toEqual(keys(en).sort())
  })

  /** `JSON.parse` keeps the last of two equal keys without a word, so a repeated key silently hides the first text. */
  function repeated(text: string): string[] {
    const found: string[] = []
    const stack: Set<string>[] = []
    for (let i = 0; i < text.length; i++) {
      const c = text[i]!
      if (c === '{') stack.push(new Set())
      else if (c === '}') stack.pop()
      else if (c === '"') {
        let j = i + 1
        while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1
        const word = text.slice(i + 1, j)
        i = j
        if (/^\s*:/.test(text.slice(j + 1, j + 12)) && stack.length) {
          const seen = stack.at(-1)!
          if (seen.has(word)) found.push(word)
          seen.add(word)
        }
      }
    }
    return found
  }

  it('no key is written twice in the same object', () => {
    for (const lang of ['en', 'zh']) expect(repeated(readFileSync(`src/renderer/i18n/locales/${lang}.json`, 'utf-8')), lang).toEqual([])
  })

  it('no translation is empty', () => {
    for (const [lang, res] of Object.entries({ en, zh })) {
      for (const key of keys(res)) {
        const value = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], res)
        expect(value, `${lang}:${key}`).toEqual(expect.any(String))
        expect((value as string).trim(), `${lang}:${key}`).not.toBe('')
      }
    }
  })
})

describe('language selection', () => {
  it('defaults to English when nothing is stored', () => {
    expect(DEFAULT_LANGUAGE).toBe('en')
    expect(readStoredLanguage()).toBe('en')
  })

  it('ignores an unknown stored value', () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'fr')
    expect(readStoredLanguage()).toBe('en')
  })

  it('switching persists the choice and updates <html lang>', async () => {
    await setLanguage('zh')
    expect(currentLanguage()).toBe('zh')
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('zh')
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(readStoredLanguage()).toBe('zh')
    expect(i18n.t('left.title')).toBe('知识库')

    await setLanguage('en')
    expect(document.documentElement.lang).toBe('en')
    expect(i18n.t('left.title')).toBe('Knowledge base')
  })
})
