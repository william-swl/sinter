import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

export function StatusBar() {
  const { t } = useTranslation()
  const [version, setVersion] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void window.sinter.getAppInfo().then((info) => {
      if (active) setVersion(info.version)
    })
    return () => {
      active = false
    }
  }, [])

  return (
    <footer className="h-6 shrink-0 px-3 flex items-center justify-between border-t border-line-subtle bg-app text-meta text-fg-3">
      <span className="font-mono-num text-xs" data-testid="app-version">
        {version && t('status.version', { version })}
      </span>
    </footer>
  )
}
