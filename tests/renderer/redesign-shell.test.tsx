import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { Combobox } from '../../src/renderer/ui/Combobox'
import { FilterPill, Switch } from '../../src/renderer/ui/Switch'
import { Toasts } from '../../src/renderer/shell/Toasts'
import { StatusBar } from '../../src/renderer/shell/StatusBar'
import { ActivityView, describe as describeEvent } from '../../src/renderer/logs/ActivityView'
import { problemAction, taskName } from '../../src/renderer/workspace/problems'
import { useSettingsDialog } from '../../src/renderer/store/settings'
import { toast, useToasts } from '../../src/renderer/store/toasts'
import { useWorkspace } from '../../src/renderer/store/workspace'
import i18n from '../../src/renderer/i18n'
import { fake, sampleView } from './fake-sinter'

beforeEach(async () => {
  await setLanguage('en')
  localStorage.clear()
  useToasts.setState({ toasts: [] })
  useWorkspace.setState({ view: sampleView() })
  useSettingsDialog.setState({ open: false, task: null })
})

it('[R-DESK-23] Switch is a labelled switch and FilterPill stays pressed while on', async () => {
  const user = userEvent.setup()
  function Demo() {
    const [on, setOn] = useState(false)
    const [pill, setPill] = useState(false)
    return (
      <>
        <Switch checked={on} onChange={setOn} label="Save downloads" />
        <FilterPill pressed={pill} onClick={() => setPill((v) => !v)}>
          Pending
        </FilterPill>
      </>
    )
  }
  render(<Demo />)
  const sw = screen.getByRole('switch', { name: 'Save downloads' })
  expect(sw).not.toBeChecked()
  await user.click(sw)
  expect(sw).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Pending' }))
  expect(screen.getByRole('button', { name: 'Pending' })).toHaveAttribute('aria-pressed', 'true')
})

it('[R-DESK-23] Combobox filters, adds with Enter, removes a chip or with Backspace, and closes on Esc or a click outside', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  function Demo() {
    const [value, setValue] = useState<string[]>(['a'])
    return (
      <>
        <Combobox
          label="Related"
          options={[
            { value: 'a', label: 'Alpha' },
            { value: 'b', label: 'Beta' },
            { value: 'c', label: 'Gamma' }
          ]}
          value={value}
          onChange={(v) => (onChange(v), setValue(v))}
        />
        <button>outside</button>
      </>
    )
  }
  render(<Demo />)
  const input = screen.getByRole('combobox', { name: 'Related' })
  await user.click(input)
  await user.type(input, 'bet')
  expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(1)
  await user.keyboard('{Enter}')
  expect(onChange).toHaveBeenLastCalledWith(['a', 'b'])
  await user.click(screen.getByRole('button', { name: 'Remove Alpha' }))
  expect(onChange).toHaveBeenLastCalledWith(['b'])
  await user.click(input)
  await user.keyboard('{Backspace}')
  expect(onChange).toHaveBeenLastCalledWith([])
  await user.click(input)
  expect(screen.getByRole('listbox')).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  await user.click(input)
  await user.click(screen.getByRole('button', { name: 'outside' }))
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
})

it('[R-DESK-24] an error toast is an alert that stays longer, and a missing route offers the settings at that task', () => {
  vi.useFakeTimers()
  try {
    render(<Toasts />)
    act(() => void toast({ tone: 'error', title: 'Failed', detail: 'no route', action: problemAction(i18n.t, { kind: 'no_route', task: 'adversarial_auditor' }, () => {}) }))
    expect(screen.getByRole('alert')).toHaveTextContent('Failed')
    act(() => void vi.advanceTimersByTime(7000))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }))
    expect(useSettingsDialog.getState()).toMatchObject({ open: true, task: 'adversarial_auditor' })
    expect(useToasts.getState().toasts).toHaveLength(0)
  } finally {
    vi.useRealTimers()
  }
})

it('[R-DESK-24] a retryable failure offers Retry; model tasks use the learner’s names', () => {
  const retry = vi.fn()
  const action = problemAction(i18n.t, { kind: 'invalid_output', message: 'x' }, retry)
  expect(action?.label).toBe('Retry')
  action?.run()
  expect(retry).toHaveBeenCalled()
  expect(taskName(i18n.t, 'adversarial_auditor')).toBe(i18n.t('settings.taskInfo.adversarial_auditor.name'))
  expect(taskName(i18n.t, 'unknown_task')).toBe('unknown_task')
})

it('[R-DESK-24] the status bar shows counts, a copyable path and the always-visible cache indicator, and no trace id', async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(<StatusBar />)
  const view = useWorkspace.getState().view!
  expect(screen.getByTestId('workspace-stats')).toHaveTextContent(`${view.concepts.length} concepts · ${view.raw.length} sources`)
  expect(screen.queryByTestId('trace-id')).not.toBeInTheDocument()
  expect(screen.getByTestId('cache-status')).toBeInTheDocument()
  await act(async () => void fireEvent.click(screen.getByTestId('workspace-path')))
  expect(writeText).toHaveBeenCalledWith(view.displayPath)
  expect(screen.getByTestId('workspace-path')).toHaveTextContent('Path copied')
})

it('[R-DESK-24] the activity feed words known events and hides the developer-only ones', async () => {
  const at = '2026-01-01T10:00:00.000Z'
  vi.mocked(fake().logs).mockResolvedValue([
    { ts: at, trace_id: 't1', event: 'llm.call', payload: { x: 1 } },
    { ts: at, trace_id: 't1', event: 'ingest.done', payload: { file: 'raw/paper.pdf', sections: 4 } },
    { ts: at, trace_id: 't1', event: 'circuit.tripped', payload: {} }
  ] as never)
  render(<ActivityView />)
  const list = await screen.findByTestId('activity-list')
  expect(within(list).getAllByRole('listitem')).toHaveLength(2)
  expect(list).toHaveTextContent('Read "paper.pdf" (4 sections)')
  expect(list).toHaveTextContent('AI service paused')
  expect(list).not.toHaveTextContent('llm.call')
  expect(describeEvent(i18n.t, { ts: at, trace_id: 't', event: 'llm.call', payload: {} } as never)).toBeNull()
  cleanup()
})

it('[R-OBS-08] the status bar’s cache numbers belong to the workspace that is open: opening another starts them afresh', async () => {
  vi.mocked(fake().cacheStats).mockResolvedValue({ sessions: [], background: [{ task: 'raw_router', calls: 4, input: 100, cacheRead: 90 }], summary: { input: 100, cacheRead: 90, savedTokens: 81, hitRate: 0.9, turns: 4 } })
  render(<StatusBar />)
  expect(await screen.findByTestId('cache-value')).toHaveTextContent('90%')
  let answer!: (v: never) => void
  vi.mocked(fake().cacheStats).mockImplementation(() => new Promise((r) => (answer = r as never)))
  act(() => useWorkspace.setState({ view: { ...sampleView(), root: '/another/workspace' } }))
  expect(screen.getByTestId('cache-value')).toHaveTextContent('—')
  await act(async () => answer({ sessions: [], background: [], summary: { input: 0, cacheRead: 0, savedTokens: 0, hitRate: null, turns: 0 } } as never))
})
