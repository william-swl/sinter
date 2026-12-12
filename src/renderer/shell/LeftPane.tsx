import { useTranslation } from 'react-i18next'

export function LeftPane() {
  const { t } = useTranslation()
  return (
    <div className="h-full flex flex-col bg-sidebar">
      <div className="h-8 px-2.5 flex items-center border-b border-line-subtle shrink-0">
        <span className="text-meta font-medium text-fg-2 flex items-center gap-1.5">
          <span className="kbd">⌘1</span>
          <span>{t('left.title')}</span>
        </span>
      </div>
      <div className="flex-1 overflow-y-auto px-2 py-2" />
    </div>
  )
}
