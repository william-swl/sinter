// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WINDOW_BACKGROUND } from '../../src/shared/ipc'

const ROOT = join(__dirname, '../..')
const TOKENS_PATH = join(ROOT, 'src/renderer/styles/tokens.css')
const css = readFileSync(TOKENS_PATH, 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`Missing ${selector}`)
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1] as string, (m[2] as string).trim()])
  )
}

const dark = block(':root')
const light = { ...dark, ...block(':root[data-theme="light"]') }
const lightOverrides = block(':root[data-theme="light"]')

type RGB = [number, number, number]

function parseColor(value: string): RGB {
  if (value.startsWith('#')) {
    const hex = value.slice(1)
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB
  }
  const parts = value.split(/\s+/).map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) throw new Error(`Unparseable color: ${value}`)
  return parts as RGB
}

/** WCAG 2.x relative luminance and contrast ratio. */
function luminance([r, g, b]: RGB): number {
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

export function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

// Text tokens used for readable content. --c-fg-3 is for meta labels (timestamps, ids, kbd hints) and is
// checked separately below.
const TEXT_TOKENS = ['--c-fg', '--c-fg-body', '--c-fg-2', '--c-accent-fg', '--c-mastered', '--c-exploring', '--c-review', '--c-error']
const SURFACES = ['--bg-app', '--bg-sidebar', '--bg-canvas', '--bg-surface', '--bg-elevated']

describe('design tokens', () => {
  it('known contrast reference: black on white is 21:1', () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5)
  })

  it.each([
    ['dark', dark],
    ['light', light]
  ] as const)('%s theme: text tokens reach WCAG AA (4.5:1) on every surface', (_name, tokens) => {
    for (const text of TEXT_TOKENS) {
      for (const surface of SURFACES) {
        const ratio = contrast(parseColor(tokens[text]!), parseColor(tokens[surface]!))
        expect(ratio, `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it.each([
    ['dark', dark],
    ['light', light]
  ] as const)('%s theme: tertiary labels also reach AA on every surface (v0.1.6 lifted the dark one)', (_name, tokens) => {
    for (const surface of SURFACES) {
      expect(contrast(parseColor(tokens['--c-fg-3']!), parseColor(tokens[surface]!)), surface).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('motion never overshoots: no easing curve goes past 1, and every duration is 120–240 ms', () => {
    for (const [name, value] of Object.entries(dark).filter(([k]) => k.startsWith('--ease-'))) {
      const [, , y2] = /cubic-bezier\(([^,]+),([^,]+),([^,]+),([^)]+)\)/.exec(value)!.slice(1).map(Number) as [number, number, number]
      const y1 = Number(/cubic-bezier\([^,]+,([^,]+),/.exec(value)![1])
      expect(Math.max(y1, y2), name).toBeLessThanOrEqual(1)
    }
    for (const [name, value] of Object.entries(dark).filter(([k]) => k.startsWith('--dur-'))) {
      const ms = Number(value.replace('ms', ''))
      expect(ms, name).toBeGreaterThanOrEqual(120)
      expect(ms, name).toBeLessThanOrEqual(240)
    }
  })

  it('light theme overrides every theme-dependent token', () => {
    const themed = Object.keys(dark).filter((k) =>
      /^--(c-|bg-|border-|shadow-|backdrop|mask-|accent-hover)/.test(k)
    )
    expect(themed.filter((k) => !(k in lightOverrides))).toEqual([])
    expect(Object.keys(lightOverrides).filter((k) => !(k in dark))).toEqual([])
  })

  it('native window background matches --bg-app in both themes', () => {
    expect(WINDOW_BACKGROUND.dark).toBe(dark['--bg-app'])
    expect(WINDOW_BACKGROUND.light).toBe(light['--bg-app'])
  })
})

describe('no raw colors outside tokens.css', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      return statSync(path).isDirectory() ? files(path) : [path]
    })

  it('renderer sources reference tokens only', () => {
    const offenders = files(join(ROOT, 'src/renderer'))
      .filter((f) => /\.(tsx?|css)$/.test(f) && f !== TOKENS_PATH)
      .flatMap((f) =>
        readFileSync(f, 'utf-8')
          .split('\n')
          .map((line, i) => ({ line, at: `${relative(ROOT, f)}:${i + 1}` }))
          .filter(({ line }) => /#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d/.test(line))
          .map(({ at, line }) => `${at}: ${line.trim()}`)
      )
    expect(offenders).toEqual([])
  })
})
