import { useEffect, useRef, useState } from 'react'
import { formatShortcut, isMacPlatform, modLabel } from '../../shared/shortcuts'
import { useOverlayRequest } from '../store/overlay'
import { useSettingsDialog } from '../store/settings'
import { openWeb } from '../browser/BrowserTab'
import { Globe } from 'lucide-react'
import { FileText, Moon, PanelLeft, PanelRight, Settings, Sun } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { currentLanguage, setLanguage } from '../i18n'
import { WorkspaceMenu } from '../workspace/WorkspaceMenu'

interface TopBarProps {
  compiler: React.ReactNode
  theme: 'light' | 'dark'
  onToggleTheme: () => void
  showLeftToggle: boolean
  showRightToggle: boolean
  onToggleLeft: () => void
  onToggleRight: () => void
  /** Whether each side pane is folded away; the toggle shows pressed while its pane is open. */
  leftCollapsed?: boolean
  rightCollapsed?: boolean
}

export function TopBar({ compiler, theme, onToggleTheme, showLeftToggle, showRightToggle, onToggleLeft, onToggleRight, leftCollapsed = false, rightCollapsed = false }: TopBarProps) {
  const { t } = useTranslation()
  const [fullscreen, setFullscreen] = useState(false)
  const language = currentLanguage()
  // The full-screen listener is registered once; a language change only tells the main process (menu language) again.
  const settled = useRef(false)
  useEffect(() => {
    const off = window.sinter.on('desktop:fullscreen', value => { settled.current = true; setFullscreen(value) })
    return off
  }, [])
  useEffect(() => {
    void window.sinter.desktopState(language).then(value => { if (!settled.current) setFullscreen(value) })
  }, [language])
  const ThemeIcon = theme === 'dark' ? Sun : Moon

  return (
    <header className={`app-drag h-10 shrink-0 flex items-center justify-between pr-3 ${isMacPlatform() && !fullscreen ? 'pl-[76px]' : 'pl-3'} border-b border-line-subtle bg-app`}>
      <div className="flex items-center gap-1 sm:gap-2.5 min-w-0">
        {showLeftToggle && (
          <button type="button" className="l-btn aria-pressed:bg-[var(--bg-selected)]" aria-pressed={!leftCollapsed} title={t('topbar.toggleLeft', { key: modLabel('B') })} aria-label={t('topbar.toggleLeft', { key: modLabel('B') })} onClick={onToggleLeft}>
            <PanelLeft className="w-3.5 h-3.5" />
          </button>
        )}
        <WorkspaceMenu />
        {compiler && <span className="hidden sm:block h-4 w-px bg-line mx-0.5" aria-hidden />}
        {compiler && (
          <button className="l-btn" aria-label={t('desk.browse')} title={t('desk.browse')} onClick={() => openWeb()}>
            <Globe size={14} />
          </button>
        )}
        {compiler && (
          <button className="l-btn" aria-label={t('desk.brief')} title={t('desk.brief')} onClick={() => useOverlayRequest.getState().ask('brief')}>
            <FileText size={14} />
          </button>
        )}
      </div>

      <div className="flex min-w-0 flex-1 items-center justify-center gap-2 overflow-x-clip px-2">{compiler}</div>
      <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
        <button type="button" className="l-btn px-2" title={`${t('settings.open')} (${modLabel(',')})`} aria-label={t('settings.open')} onClick={() => useSettingsDialog.getState().show()}>
          <Settings className="w-3.5 h-3.5" />
        </button>
        <button type="button" className="l-btn px-2" title={t('topbar.switchTheme')} aria-label={t('topbar.switchTheme')} onClick={onToggleTheme}>
          <ThemeIcon className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="l-btn font-mono-num text-meta px-2"
          title={t('topbar.switchLanguage')}
          aria-label={`${t('topbar.switchLanguage')}: ${t('topbar.languageLabel')}`}
          onClick={() => void setLanguage(currentLanguage() === 'en' ? 'zh' : 'en')}
        >
          {t('topbar.languageLabel')}
        </button>
        {showRightToggle && (
          <button type="button" className="l-btn aria-pressed:bg-[var(--bg-selected)]" aria-pressed={!rightCollapsed} title={t('topbar.toggleRight', { key: formatShortcut('mod+shift+B') })} aria-label={t('topbar.toggleRight', { key: formatShortcut('mod+shift+B') })} onClick={onToggleRight}>
            <PanelRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </header>
  )
}
