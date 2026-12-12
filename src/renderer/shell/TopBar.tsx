import { Moon, PanelLeft, PanelRight, Sun } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { currentLanguage, setLanguage } from '../i18n'

interface TopBarProps {
  theme: 'light' | 'dark'
  onToggleTheme: () => void
  showLeftToggle: boolean
  showRightToggle: boolean
  onToggleLeft: () => void
  onToggleRight: () => void
}

export function TopBar({ theme, onToggleTheme, showLeftToggle, showRightToggle, onToggleLeft, onToggleRight }: TopBarProps) {
  const { t } = useTranslation()
  const ThemeIcon = theme === 'dark' ? Sun : Moon

  return (
    <header className="app-drag h-10 shrink-0 flex items-center justify-between pr-3 pl-[76px] border-b border-line-subtle bg-app">
      <div className="flex items-center gap-2.5 min-w-0">
        {showLeftToggle && (
          <button type="button" className="l-btn" title={t('topbar.toggleLeft')} aria-label={t('topbar.toggleLeft')} onClick={onToggleLeft}>
            <PanelLeft className="w-3.5 h-3.5" />
          </button>
        )}
        <span className="flex items-center gap-1.5 h-7 px-2 rounded-control">
          <span className="w-4 h-4 rounded-[4px] flex items-center justify-center text-2xs font-semibold text-on-accent bg-linear-135 from-accent to-review">
            S
          </span>
          <span className="font-medium text-ui tracking-tight">Sinter</span>
        </span>
      </div>

      <div className="flex items-center gap-1">
        <button type="button" className="l-btn px-2" title={t('topbar.switchTheme')} aria-label={t('topbar.switchTheme')} onClick={onToggleTheme}>
          <ThemeIcon className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="l-btn font-mono-num text-meta px-2"
          title={t('topbar.switchLanguage')}
          onClick={() => void setLanguage(currentLanguage() === 'en' ? 'zh' : 'en')}
        >
          {t('topbar.languageLabel')}
        </button>
        {showRightToggle && (
          <button type="button" className="l-btn" title={t('topbar.toggleRight')} aria-label={t('topbar.toggleRight')} onClick={onToggleRight}>
            <PanelRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </header>
  )
}
