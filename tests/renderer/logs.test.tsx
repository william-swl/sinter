import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { LogsView, summarize } from '../../src/renderer/logs/LogsView'
import { fake } from './fake-sinter'

beforeEach(() => setLanguage('en'))

it('[R-DESK-12] logs search by keyword, fold the payload to one line and expand to copyable JSON', async () => {
  vi.mocked(fake().logs).mockResolvedValue([
    { ts: '2026-12-12T10:00:00Z', trace_id: 'tr_1', event: 'ingest.done', payload: { file: 'a.pdf', n: 3 } },
    { ts: '2026-12-12T10:01:00Z', trace_id: 'tr_2', event: 'chat.sent', payload: { q: 'hello' } }
  ] as never)
  render(<LogsView />)
  expect(await screen.findAllByTestId('log-row')).toHaveLength(2)
  expect(summarize({ file: 'a.pdf', n: 3 })).toBe('file=a.pdf n=3')
  expect(screen.queryByTestId('log-json')).not.toBeInTheDocument()
  fireEvent.change(screen.getByPlaceholderText(/Search the log/), { target: { value: 'hello' } })
  expect(screen.getAllByTestId('log-row')).toHaveLength(1)
  fireEvent.click(screen.getByText(/q=hello/))
  expect(screen.getByTestId('log-json')).toHaveTextContent('"q": "hello"')
})
