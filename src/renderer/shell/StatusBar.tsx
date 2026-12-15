import { Folder } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkspace } from '../store/workspace'
import { useLearning } from '../store/learning'

export function StatusBar() {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)
  const compiler = useLearning((s) => s.compiler)
  const [version, setVersion] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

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
          <button
            type="button"
            className="flex items-center gap-1.5 truncate select-text hover:text-fg-2"
            data-testid="workspace-path"
            title={t('status.pathTip', { path: view.displayPath })}
            onClick={() => void navigator.clipboard.writeText(view.displayPath).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}
          >
            <Folder className="w-3 h-3 shrink-0" />
            <span className="font-mono-num text-xs truncate">{copied ? t('status.copiedPath') : view.displayPath}</span>
          </button>
        )}
        {view && (
          <>
            <span className="hidden sm:inline text-ink/10">|</span>
            <span className="hidden sm:inline whitespace-nowrap" data-testid="workspace-stats">
              {t('status.stats', { concepts: view.concepts.length, sources: view.raw.length })}
            </span>
          </>
        )}
      </div>
      <div className="flex items-center gap-3 shrink-0">
        {view && compiler.state === 'running' && <span data-testid="status-syncing">{t('status.syncing')}</span>}
        <span className="font-mono-num text-xs" data-testid="app-version">
          {version && t('status.version', { version })}
        </span>
      </div>
    </footer>
  )
}
