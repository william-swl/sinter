import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DetectedCli, RouteEntry, SettingsView } from '../../shared/settings'
import { ModelPicker, modelGroups, pickedTasks } from '../settings/ModelPicker'
import { useSettingsDialog } from '../store/settings'
import { toast } from '../store/toasts'

/**
 * R-PROV-28: the main model in the status bar. It opens the same grouped picker as Settings and switches the model of this workspace without opening the dialog.
 * It writes where the choice already lives: this project's own route when it has one for the chat task, the shared default otherwise.
 */
export function ModelCapsule() {
  const { t } = useTranslation()
  const [view, setView] = useState<SettingsView | null>(null)
  const [detected, setDetected] = useState<DetectedCli[] | null>(null)
  const [busy, setBusy] = useState(false)
  // Settings changed while the dialog was open show here the moment it closes.
  const dialogOpen = useSettingsDialog((s) => s.open)
  const seq = useRef(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => void (mounted.current = false)
  }, [])
  const load = useCallback(() => {
    const mine = ++seq.current
    void window.sinter.settings.get().then(
      (v) => mine === seq.current && mounted.current && setView(v),
      () => {}
    )
  }, [])
  useEffect(() => {
    if (!dialogOpen) load()
  }, [dialogOpen, load])
  useEffect(() => {
    let live = true
    void window.sinter.settings.detectClis().then(
      (d) => live && setDetected(d),
      () => {}
    )
    return () => {
      live = false
    }
  }, [])
  if (!view) return null
  const scope: 'global' | 'project' = view.overrides?.chat_primary ? 'project' : 'global'
  const effective = (task: (typeof view.tasks)[number]): RouteEntry | undefined => (scope === 'project' ? (view.overrides?.[task] ?? view.routing[task]) : view.routing[task])
  const main = effective('chat_primary')
  const pick = async (provider: string, model: string) => {
    if (busy) return
    setBusy(true)
    try {
      for (const task of pickedTasks(view.tasks, effective).tasks) await window.sinter.settings.setRoute({ task, scope, route: { provider, model } })
    } catch (e) {
      toast({ tone: 'error', title: t('settings.capsuleFailed'), detail: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    } finally {
      // What was written before a failure is on disk: read it back either way.
      if (mounted.current) {
        setBusy(false)
        load()
      }
    }
  }
  return (
    <div data-testid="model-capsule">
      <ModelPicker groups={modelGroups(view, detected, main)} value={main} ariaLabel={t('settings.capsuleLabel')} disabled={busy} up compact onPick={(p, m) => void pick(p, m)} />
    </div>
  )
}
