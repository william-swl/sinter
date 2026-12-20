import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLearning } from '../store/learning'
import { useNewConcept } from '../store/newConcept'
import { useWorkspace } from '../store/workspace'
import { Modal } from '../ui/Modal'

/** R-DESK-14: create a concept from anywhere — a title and where it hangs, without opening the graph. */
export function NewConceptDialog() {
  const open = useNewConcept((s) => s.open)
  const view = useWorkspace((s) => s.view)
  if (!open || !view) return null
  return <Form root={view.root} concepts={view.concepts} />
}

function Form({ root, concepts }: { root: string; concepts: { id: string; title: string; depth: number }[] }) {
  const { t } = useTranslation()
  const close = useNewConcept((s) => s.close)
  const preset = useNewConcept.getState().preset
  const [title, setTitle] = useState(preset.title ?? '')
  const [parent, setParent] = useState(() => (concepts.some((c) => c.id === useNewConcept.getState().parent) ? useNewConcept.getState().parent : 'root'))
  const [busy, setBusy] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  // R-DESK-14: the dialog closes only when the concept exists; otherwise it says what was wrong and keeps what was typed.
  const [problem, setProblem] = useState<string | null>(null)
  const submit = async () => {
    if (!title.trim() || busy) return
    setBusy(true)
    setProblem(null)
    const result = await window.sinter.change(root, { kind: 'add', title: title.trim(), parent, ...(preset.related?.length ? { related_raw: preset.related } : {}) }).catch(() => 'fail' as const)
    if (result === 'ok') {
      // The dialog was closed (and maybe another opened) or another workspace was opened while this was saved: that is not this answer's to close or open.
      if (!mounted.current || useWorkspace.getState().view?.root !== root) return
      close()
      openWhenListed(root, parent, title.trim(), new Set(concepts.map(c => c.id)))
      return
    }
    if (!mounted.current) return
    setProblem(t(`desk.addFailed.${result === 'conflict' || result === 'invalid' ? result : 'fail'}`))
    setBusy(false)
  }
  return (
    <Modal title={t('desk.newConcept')} width="w-[440px]" onClose={() => !busy && close()} testId="new-concept">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <label className="block text-meta text-fg-2">
          {t('desk.title')}
          <input autoFocus required className="l-input" placeholder={t('desk.titlePlaceholder')} value={title} onChange={(e) => (setTitle(e.target.value), setProblem(null))} />
        </label>
        <label className="block text-meta text-fg-2">
          {t('desk.parentId')}
          <select className="l-select" value={parent} onChange={(e) => setParent(e.target.value)}>
          <option value="root">{t('desk.root')}</option>
          {concepts.map((c) => (
            <option key={c.id} value={c.id}>
              {'\u00a0\u00a0'.repeat(c.depth)}{c.title}
            </option>
          ))}
          </select>
        </label>
        {preset.related && preset.related.length > 0 && (
          <p className="m-0 text-meta text-fg-2" data-testid="new-concept-related">
            {t('desk.conceptFrom', { files: preset.related.map((f) => f.split('/').pop()).join(', ') })}
          </p>
        )}
        {problem && (
          <p role="alert" className="text-meta text-danger" data-testid="new-concept-problem">
            {problem}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="l-btn l-btn-subtle px-3" disabled={busy} onClick={close}>
            {t('desk.cancel')}
          </button>
          <button className="l-btn l-btn-primary px-3" disabled={!title.trim() || busy}>
            {t('desk.add')}
          </button>
        </div>
      </form>
    </Modal>
  )
}

/** The new concept appears in the workspace a moment after it is written; open its tab as soon as it is listed. */
function openWhenListed(root: string, parent: string, title: string, before: Set<string>) {
  const find = () => {
    const view = useWorkspace.getState().view
    return view?.root === root ? view.concepts.find(c => !before.has(c.id) && (c.parent_id ?? 'root') === parent && c.title === title) : undefined
  }
  // Only a tab the hand has not left is jumped from: if another one was opened meanwhile, it stays.
  const from = useLearning.getState().active?.id
  const open = (c: NonNullable<ReturnType<typeof find>>) => useLearning.getState().active?.id === from && useLearning.getState().show({ id: c.id, title: c.title, data: 'concept' })
  const now = find()
  if (now) return open(now)
  const stop = useWorkspace.subscribe(() => {
    const c = find()
    if (!c) return
    stop()
    clearTimeout(timer)
    open(c)
  })
  const timer = setTimeout(stop, 5000)
}
