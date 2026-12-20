import { isMod } from '../../shared/shortcuts'
import { Bold, Code, Eye, Heading2, Italic, List, Quote } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SourceOutline } from '../../shared/workspace'
import { RichText } from '../chat/RichText'
import { useWorkspace } from '../store/workspace'
import { useCitations } from './shared'

const KEY = 'sinter.editor.preview'
/** The width of the completion list (`w-72`), for keeping it inside the box. */
const POPUP_WIDTH = 288
/** One hidden copy of the text serves every measurement, in every editor, instead of a new element each time. */
let copy: HTMLDivElement | null = null
const measuringCopy = () => (copy ??= document.createElement('div'))
const readPreview = () => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

/** The `[^` the caret is inside of, and what has been typed after it (a file name may contain spaces). */
const OPEN_CITE = /\[\^([^\][\r\n]*)$/

interface Suggestion {
  key: string
  label: string
  detail: string
  /** The text that replaces what was typed after `[^`. */
  insert: string
}

/**
 * Markdown with a light toolbar, a live preview beside it (or under it when narrow), and `[^` completion: type it, pick a source,
 * then a passage, and the anchor is written for you. The text stays plain Markdown in the file.
 */
export function MarkdownEditor({ value, onChange, onCitation, minHeight = 'min-h-40' }: { value: string; onChange: (next: string) => void; onCitation?: (c: import('../../shared/workspace').Citation) => void; minHeight?: string }) {
  const { t } = useTranslation()
  const box = useRef<HTMLTextAreaElement>(null)
  const [preview, setPreview] = useState(readPreview)
  const raw = useWorkspace((s) => s.view?.raw) ?? []
  const root = useWorkspace((s) => s.view?.root)
  const [caret, setCaret] = useState(0)
  const [pick, setPick] = useState(0)
  // Esc closes the completion for the `[^` it was open at; moving the caret out of it (or typing a new `[^`) allows it again.
  const [dismissed, setDismissed] = useState<number | null>(null)
  const previewBox = useRef<HTMLDivElement>(null)
  // A source's contents: the outline, null when it has none, or 'error' when it could not be read (kept so it can be retried, not mistaken for "empty").
  const [outlines, setOutlines] = useState<Record<string, SourceOutline | null | 'error'>>({})
  const citations = useCitations(value, preview)

  const upto = value.slice(0, caret)
  const found = OPEN_CITE.exec(upto)
  const open = found && found.index !== dismissed ? found : null
  const typed = open?.[1] ?? ''
  const hash = typed.indexOf('#')
  const file = hash >= 0 ? typed.slice(0, hash) : ''
  // An outline is for one workspace, and a file that was empty when it was not indexed yet is asked again once it is.
  const slot = `${root}\n${file}\n${raw.find((f) => f.file === file)?.indexed ?? ''}`
  useEffect(() => {
    if (hash < 0 || !file || slot in outlines) return
    let live = true
    void Promise.resolve(window.sinter.source.outline(file)).then(
      (o) => live && setOutlines((s) => ({ ...s, [slot]: o ?? null })),
      () => live && setOutlines((s) => ({ ...s, [slot]: 'error' }))
    )
    return () => {
      live = false
    }
  }, [hash, file, slot, outlines])
  const loaded = outlines[slot]
  const outline = typeof loaded === 'object' ? loaded : null
  const outlineFailed = loaded === 'error'
  const suggestions: Suggestion[] = !open
    ? []
    : hash < 0
      ? raw
          .filter((f) => f.indexed && `${f.name} ${f.file}`.toLowerCase().includes(typed.toLowerCase()))
          .slice(0, 8)
          .map((f) => ({ key: f.file, label: f.name, detail: f.file, insert: `${f.file}#` }))
      : (outline?.chunks ?? [])
          .filter((c) => `${c.id} ${outline!.sections.find((x) => x.id === c.sectionId)?.title ?? ''} ${c.page ? `p${c.page} page ${c.page}` : ''}`.toLowerCase().includes(typed.slice(hash + 1).toLowerCase()))
          .slice(0, 8)
          .map((c) => ({ key: c.id, label: `${c.page ? t('chat.pageN', { n: c.page }) + ' · ' : ''}${outline!.sections.find((s) => s.id === c.sectionId)?.title ?? c.id}`, detail: c.id, insert: `${file}#${c.id}]` }))
  const listShown = suggestions.length > 0 || (!!open && hash >= 0)
  /**
   * Replaces `[from, to)` with `text` and selects `[selFrom, selTo)` afterwards. The browser's own text insertion is used when it can, so ⌘Z
   * takes the formatting back like any typing; otherwise the controlled value is set and the selection put back by hand.
   */
  const edit = (from: number, to: number, text: string, selFrom: number, selTo: number) => {
    const el = box.current
    if (!el) return
    el.focus()
    el.setSelectionRange(from, to)
    const native = typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)
    if (!native) onChange(value.slice(0, from) + text + value.slice(to))
    const next = value.slice(0, from) + text + value.slice(to)
    requestAnimationFrame(() => {
      // Typing on in the meantime has moved the caret on; putting it back here would pull it to the old spot.
      if (document.activeElement !== el || el.value !== next) return
      el.setSelectionRange(selFrom, selTo)
      setCaret(selTo)
    })
  }
  const choose = (sug: Suggestion) => {
    if (!open) return
    const start = caret - typed.length
    const at = start + sug.insert.length
    // The `]` the insertion ends with may already be there (the editor closed the bracket): take it over instead of doubling it.
    const eat = sug.insert.endsWith(']') && value[caret] === ']' ? 1 : 0
    edit(start, caret + eat, sug.insert, at, at)
  }
  /** Wraps the selection (or inserts the markers around the caret). */
  const wrap = (before: string, after = before) => {
    const el = box.current
    if (!el) return
    const { selectionStart: a, selectionEnd: b } = el
    const selected = value.slice(a, b)
    // The markers are right outside the selection, or are the selection's own first and last characters: either way a second press takes them off.
    // A single `*` next to another is half of a bold marker (`**x**`): italics go around it, they are not taken off it.
    const insideBold = before.length === 1 && (value[a - 2] === before || value[b + 1] === after)
    if (!insideBold && value.slice(0, a).endsWith(before) && value.slice(b).startsWith(after)) {
      return edit(a - before.length, b + after.length, selected, a - before.length, b - before.length)
    }
    if (selected.length >= before.length + after.length && selected.startsWith(before) && selected.endsWith(after) && !(before.length === 1 && selected[1] === before)) {
      const inner = selected.slice(before.length, selected.length - after.length)
      // `**one** and **two**` starts and ends with markers but is two spans: taking those off would merge them into one wrong span.
      const closed = inner.indexOf(after)
      const crossed = (before.length > 1 || before === '`') && closed >= 0 && inner.indexOf(before, closed + after.length) >= 0
      if (!crossed) return edit(a, b, inner, a, a + inner.length)
    }
    edit(a, b, before + value.slice(a, b) + after, a + before.length, b + before.length)
  }
  /** Puts a marker at the start of every selected line; the selection keeps covering the same text. */
  const prefix = (marker: string) => {
    const el = box.current
    if (!el) return
    const { selectionStart: a, selectionEnd: b } = el
    const from = value.slice(0, a).lastIndexOf('\n') + 1
    const end = value.indexOf('\n', b)
    const to = end < 0 ? value.length : end
    const lines = value.slice(from, to).split('\n')
    const strip = marker === '' || (marker !== '  ' && lines.every(l => l.startsWith(marker)))
    const changed = lines.map(l => !strip ? marker + l : marker ? l.slice(marker.length) : l.replace(/^ {1,2}/, ''))
    const text = changed.join('\n')
    const delta = changed[0]!.length - lines[0]!.length
    const start = Math.max(from, a + delta)
    edit(from, to, text, start, Math.max(start, b + text.length - (to - from)))
  }
  const [popup, place] = useState<React.CSSProperties>({})
  const scrolling = useRef(0)
  const listId = useId()
  // The chosen row stays in view when the arrow keys run past the visible part of a long list.
  useEffect(() => {
    if (listShown && suggestions.length) document.getElementById(`${listId}-${Math.min(pick, suggestions.length - 1)}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [pick, listShown, suggestions.length, listId])
  useEffect(() => () => cancelAnimationFrame(scrolling.current), [])
  /** Puts the completion list at the caret, measured on a hidden copy of the text (so soft-wrapped lines count), and flips it when the caret is near the right or bottom edge. */
  const locate = (el: HTMLTextAreaElement) => {
    const style = getComputedStyle(el)
    const height = parseFloat(style.lineHeight) || 20
    const mirror = measuringCopy()
    mirror.textContent = ''
    for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textTransform', 'wordSpacing', 'textIndent', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing'] as const) mirror.style[p] = style[p]
    Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', width: `${(el.clientWidth ? el.clientWidth + parseFloat(style.borderLeftWidth || '0') + parseFloat(style.borderRightWidth || '0') : el.offsetWidth)}px`, whiteSpace: 'pre-wrap', overflowWrap: 'break-word' })
    mirror.textContent = el.value.slice(0, el.selectionStart)
    const marker = document.createElement('span')
    marker.textContent = '\u200b'
    mirror.appendChild(marker)
    if (!mirror.isConnected) document.body.appendChild(mirror)
    const x = marker.offsetLeft - el.scrollLeft
    const y = marker.offsetTop - el.scrollTop
    const left = Math.max(0, Math.min(x, el.clientWidth - POPUP_WIDTH))
    // The list takes the room that is left on its side of the caret (never less than a few rows, never more than its usual height).
    const room = (space: number) => Math.min(192, Math.max(96, space - 8))
    place({ left, ...(y > el.clientHeight / 2 ? { bottom: Math.max(0, el.clientHeight - y), maxHeight: room(y) } : { top: Math.max(0, y + height), maxHeight: room(el.clientHeight - y - height) }) })
  }
  // The box changes width when the preview opens or the pane is dragged; an open list is measured again then.
  useEffect(() => {
    const el = box.current
    if (!listShown || !el || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => locate(el))
    watch.observe(el)
    return () => watch.disconnect()
  }, [listShown, preview])
  const TOOLS = [
    { key: 'heading', icon: Heading2 },
    { key: 'bold', icon: Bold },
    { key: 'italic', icon: Italic },
    { key: 'list', icon: List },
    { key: 'quote', icon: Quote },
    { key: 'code', icon: Code }
  ] as const
  const act = (key: (typeof TOOLS)[number]['key']) => {
    if (key === 'heading') prefix('## ')
    else if (key === 'bold') wrap('**')
    else if (key === 'italic') wrap('*')
    else if (key === 'list') prefix('- ')
    else if (key === 'quote') prefix('> ')
    else wrap('`')
  }

  return (
    <div className="flex-1 flex flex-col gap-1.5 min-h-0" data-testid="markdown-editor">
      <div className="flex items-center gap-0.5" role="toolbar" aria-label={t('desk.ed_format')}>
        {TOOLS.map(({ key, icon: Icon }) => (
          <button key={key} type="button" className="l-btn !px-1.5" title={t(`desk.ed_${key}`)} aria-label={t(`desk.ed_${key}`)} onMouseDown={(e) => e.preventDefault()} onClick={() => act(key)}>
            <Icon className="w-3.5 h-3.5" />
          </button>
        ))}
        <span className="flex-1" />
        <button
          type="button"
          className="l-btn px-2 gap-1 text-meta"
          aria-pressed={preview}
          onClick={() => {
            setPreview(!preview)
            try {
              localStorage.setItem(KEY, preview ? '0' : '1')
            } catch {
              // The choice then lasts until the editor closes.
            }
          }}
        >
          <Eye className="w-3.5 h-3.5" />
          {t('desk.ed_preview')}
        </button>
      </div>
      <div className="flex-1 flex flex-wrap gap-2 min-h-0">
        <div className="relative flex-1 basis-[300px] flex flex-col min-h-0">
          <textarea
            ref={box}
            aria-label={t('desk.ed_markdown')}
            role="combobox"
            aria-expanded={listShown}
            aria-autocomplete="list"
            aria-controls={listShown ? listId : undefined}
            aria-activedescendant={listShown && suggestions.length ? `${listId}-${Math.min(pick, suggestions.length - 1)}` : undefined}
            className={`l-input !mt-0 flex-1 ${minHeight} p-3 font-mono-num text-fg-body select-text`}
            value={value}
            onChange={(e) => {
              onChange(e.target.value)
              // The list is only placed when the caret is in a citation: measuring a copy of the whole text on every keystroke is for that case alone.
              if (OPEN_CITE.test(e.target.value.slice(0, e.target.selectionStart))) locate(e.currentTarget)
              setCaret(e.target.selectionStart)
              setPick(0)
              if (!OPEN_CITE.test(e.target.value.slice(0, e.target.selectionStart))) setDismissed(null)
            }}
            onSelect={(e) => {
              if (OPEN_CITE.test(e.currentTarget.value.slice(0, e.currentTarget.selectionStart))) locate(e.currentTarget)
              // A plain caret move outside a citation changes nothing the list shows, so it does not re-render the editor.
              if (OPEN_CITE.test(e.currentTarget.value.slice(0, e.currentTarget.selectionStart)) || OPEN_CITE.test(value.slice(0, caret))) setCaret(e.currentTarget.selectionStart)
              if (dismissed !== null && OPEN_CITE.exec(e.currentTarget.value.slice(0, e.currentTarget.selectionStart))?.index !== dismissed) setDismissed(null)
            }}
            onScroll={(e) => {
              const el = e.currentTarget
              // The list only needs to follow the caret while it is showing; measuring on every scroll tick of a long text is what made it stutter.
              if (listShown && !scrolling.current) {
                scrolling.current = requestAnimationFrame(() => {
                  scrolling.current = 0
                  if (box.current) locate(box.current)
                })
              }
              // The preview follows the text by proportion.
              const pv = previewBox.current
              if (pv && el.scrollHeight > el.clientHeight) pv.scrollTop = (el.scrollTop / (el.scrollHeight - el.clientHeight)) * (pv.scrollHeight - pv.clientHeight)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (open && e.key === 'Escape') {
                e.stopPropagation()
                return setDismissed(open.index)
              }
              const key = e.key.toLowerCase()
              if (isMod(e) && !e.altKey && ['b','i','e'].includes(key)) {
                e.preventDefault()
                return wrap(key === 'b' ? '**' : key === 'i' ? '*' : '`')
              }
              if (!suggestions.length) {
                // Tab indents only where indenting means something (several lines, or a list item); anywhere else it leaves the box, so the keyboard is not trapped.
                if (e.key === 'Tab' && !open) {
                  const { selectionStart: a, selectionEnd: b } = e.currentTarget
                  const line = value.slice(value.slice(0, a).lastIndexOf('\n') + 1).split('\n')[0]!
                  if (value.slice(a, b).includes('\n') || /^\s*([-*+]|\d+\.)\s/.test(line)) {
                    e.preventDefault()
                    prefix(e.shiftKey ? '' : '  ')
                  }
                }
                return
              }
              const at = Math.min(pick, suggestions.length - 1)
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setPick((at + (e.key === 'ArrowDown' ? 1 : suggestions.length - 1)) % suggestions.length)
              } else if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault()
                choose(suggestions[at]!)
              }
            }}
          />
          {listShown && (
            <ul id={listId} role="listbox" aria-label={t('desk.ed_cite')} style={popup} className={`absolute max-w-full z-20 m-0 p-1 list-none w-72 max-h-48 overflow-y-auto rounded-lg border border-line bg-elevated shadow-[var(--shadow-modal)]`}>
              {!suggestions.length && outlineFailed && (
                <li role="alert" className="p-2 text-danger">
                  {t('chat.outlineFailed')}{' '}
                  <button type="button" className="underline" onMouseDown={(e) => e.preventDefault()} onClick={() => setOutlines((s) => Object.fromEntries(Object.entries(s).filter(([name]) => name !== slot)))}>
                    {t('desk.retry')}
                  </button>
                </li>
              )}
              {!suggestions.length && !outlineFailed && <li role="status" className="p-2">{t(file && !(slot in outlines) ? 'loadingSections' : 'noSections')}</li>}
              {suggestions.map((s, i) => (
                // The row itself is the option: a button inside it would be a second, nested control.
                <li key={s.key} id={`${listId}-${i}`} role="option" className="l-row w-full text-left cursor-pointer aria-selected:bg-[var(--bg-selected)]" aria-selected={i === Math.min(pick, suggestions.length - 1)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(s)}>
                  <span className="truncate flex-1">{s.label}</span>
                  <span className="font-mono-num text-xs text-fg-3 truncate max-w-[40%]">{s.detail}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {preview && (
          <div ref={previewBox} className="flex-1 basis-[300px] min-h-32 overflow-auto rounded-md border border-line-subtle p-3 text-body leading-[1.7] text-fg-body select-text" data-testid="markdown-preview">
            <RichText text={value} citations={citations} {...(onCitation ? { onCitation } : {})} />
          </div>
        )}
      </div>
    </div>
  )
}
