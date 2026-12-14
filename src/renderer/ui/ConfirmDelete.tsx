import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from './Modal'

/** R-DESK-15: the one confirmation every delete goes through — says what goes, what is kept, and whether it can come back. */
export function ConfirmDelete({ title, children, onConfirm, onClose }: { title: ReactNode; children: ReactNode; onConfirm: () => void; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <Modal title={title} width="w-[440px]" onClose={onClose} testId="confirm-delete">
      <div className="text-fg-body space-y-1">{children}</div>
      <div className="flex gap-2 mt-4 justify-end">
        <button className="l-btn l-btn-subtle px-3" autoFocus onClick={onClose}>
          {t('desk.cancel')}
        </button>
        <button className="l-btn l-btn-danger px-3" onClick={onConfirm}>
          {t('desk.delete')}
        </button>
      </div>
    </Modal>
  )
}
