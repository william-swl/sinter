import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { commit } from '../editor/drafts'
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

function Form({ root, concepts }: { root: string; concepts: { id: string; title: string }[] }) {
  const { t } = useTranslation()
  const close = useNewConcept((s) => s.close)
  const [title, setTitle] = useState('')
  const [parent, setParent] = useState(() => (concepts.some((c) => c.id === useNewConcept.getState().parent) ? useNewConcept.getState().parent : 'root'))
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!title.trim() || busy) return
    setBusy(true)
    if (await commit(root, { kind: 'add', title: title.trim(), parent })) close()
    else setBusy(false)
  }
  return (
    <Modal title={t('desk.newConcept')} width="w-[440px]" onClose={close} testId="new-concept">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <input autoFocus required className="l-input !mt-0" aria-label={t('desk.title')} placeholder={t('desk.title')} value={title} onChange={(e) => setTitle(e.target.value)} />
        <select className="l-select !mt-0" aria-label={t('desk.parentId')} value={parent} onChange={(e) => setParent(e.target.value)}>
          <option value="root">{t('desk.root')}</option>
          {concepts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        <div className="flex justify-end gap-2">
          <button type="button" className="l-btn l-btn-subtle px-3" onClick={close}>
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
