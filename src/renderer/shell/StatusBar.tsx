import { Folder } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkspace } from '../store/workspace'
import { useLearning } from '../store/learning'
import { toast } from '../store/toasts'
import { pathParts } from '../ui/path'
import { CacheStatus } from './CacheStatus'
import { ModelCapsule } from './ModelCapsule'

/** `/Users/me/very/long/path/project` → `/Users/me/…/project`: the start and the workspace's own name stay. */
export function middleEllipsis(path: string, max = 48): string {
  if (path.length <= max) return path
  const sep = path.includes('\\') && !path.includes('/') ? '\\' : '/'
  const parts = pathParts(path)
  const tail = parts.slice(-2).join(sep)
  const head = parts.slice(0, 3).join(sep)
  return `${head}${sep}…${sep}${tail}`.length < path.length ? `${head}${sep}…${sep}${tail}` : path
}

export function StatusBar() {
  const { t } = useTranslation()
  const view = useWorkspace((s) => s.view)
  const compiler = useLearning((s) => s.compiler)
  const [version, setVersion] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])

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
            onClick={() =>
              void navigator.clipboard.writeText(view.displayPath).then(
                () => {
                  setCopied(true)
                  if (timer.current) clearTimeout(timer.current)
                  timer.current = setTimeout(() => setCopied(false), 1500)
                },
                () => toast({ tone: 'warn', title: t('chat.copyFailed') })
              )
            }
          >
            <Folder className="w-3 h-3 shrink-0" />
            <span className="font-mono-num text-xs truncate">{copied ? t('status.copiedPath') : middleEllipsis(view.displayPath)}</span>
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
        {view && <ModelCapsule key={view.root} />}
        {view && <CacheStatus key={view.root} />}
        <span className="font-mono-num text-xs" data-testid="app-version">
          {version && t('status.version', { version })}
        </span>
      </div>
    </footer>
  )
}
