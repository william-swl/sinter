import { Folder } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkspace } from '../store/workspace'
import { CacheStatus } from './CacheStatus'

export function StatusBar() {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)
  const traceId = useWorkspace((s) => s.traceId)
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
    <footer className="h-6 shrink-0 px-3 flex items-center justify-between gap-3 border-t border-line-subtle bg-app text-meta text-fg-3">
      <div className="flex items-center gap-3 min-w-0">
        {view && (
          <span className="flex items-center gap-1.5 truncate" data-testid="workspace-path">
            <Folder className="w-3 h-3 shrink-0" />
            <span className="font-mono-num text-xs truncate">{view.displayPath}</span>
          </span>
        )}
        {view && traceId && (
          <>
            <span className="hidden sm:inline text-ink/10">|</span>
            <span className="hidden sm:flex items-center gap-1.5">
              <span>trace_id:</span>
              <span className="font-mono-num text-xs text-fg-2 select-text" data-testid="trace-id">
                {traceId}
              </span>
            </span>
          </>
        )}
      </div>
      <div className="flex items-center gap-3 shrink-0">
        {view && <CacheStatus />}
        <span className="font-mono-num text-xs" data-testid="app-version">
          {version && t('status.version', { version })}
        </span>
      </div>
    </footer>
  )
}
