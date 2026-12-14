import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from './Modal'

/**
 * R-DESK-15: the one confirmation every delete goes through — says what goes, what is kept, and whether it can come back.
 * `onConfirm` may take a while (moving a file to the Trash, clearing a cache): the buttons stay disabled until it is done.
 */
export function ConfirmDelete({ title, children, onConfirm, onClose }: { title: ReactNode; children: ReactNode; onConfirm: () => void | Promise<void>; onClose: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const run = async () => {
    if (busy) return
    setBusy(true)
    try {
      await onConfirm()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={title} width="w-[440px]" onClose={() => !busy && onClose()} testId="confirm-delete">
      <div className="text-fg-body space-y-1">{children}</div>
      <div className="flex gap-2 mt-4 justify-end">
        <button className="l-btn l-btn-subtle px-3" autoFocus disabled={busy} onClick={onClose}>
          {t('desk.cancel')}
        </button>
        <button className="l-btn l-btn-danger px-3" disabled={busy} aria-busy={busy} onClick={() => void run()}>
          {busy ? t('desk.deleting') : t('desk.delete')}
        </button>
      </div>
    </Modal>
  )
}
