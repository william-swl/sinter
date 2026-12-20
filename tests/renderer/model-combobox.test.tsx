import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../../src/renderer/i18n'
import { ModelCombobox } from '../../src/renderer/ui/ModelCombobox'

const setup = (over: Partial<Parameters<typeof ModelCombobox>[0]> = {}) => {
  const onChange = vi.fn()
  const onCommit = vi.fn()
  const onRefresh = vi.fn()
  render(<ModelCombobox value="beta" options={['alpha', 'beta', 'gamma']} ariaLabel="Model" onChange={onChange} onCommit={onCommit} onRefresh={onRefresh} {...over} />)
  return { onChange, onCommit, onRefresh, user: userEvent.setup() }
}

describe('model combobox', () => {
  beforeEach(() => setLanguage('en'))

  it('[R-PROV-23] opening it shows the whole list even when a value is already set; only typing filters', async () => {
    const { user } = setup()
    await user.click(screen.getByLabelText('Model'))
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['alpha', 'beta', 'gamma'])
    await user.clear(screen.getByLabelText('Model'))
    await user.type(screen.getByLabelText('Model'), 'gam')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['gamma'])
  })

  it('[R-PROV-23] arrow keys move, Enter picks, Escape closes the list only, and a name that is not listed is kept as typed', async () => {
    const { user, onChange, onCommit } = setup()
    const box = screen.getByLabelText('Model')
    await user.click(box)
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    expect(onChange).toHaveBeenLastCalledWith('beta')
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show the model list' }))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    await user.clear(box)
    await user.type(box, 'my-own-model{Enter}')
    expect(onChange).toHaveBeenLastCalledWith('my-own-model')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('[R-PROV-23] the refresh button asks for a new list, an empty list says so, and leaving the box empty restores the last text', async () => {
    const { user, onRefresh, onCommit } = setup({ options: [], onBlurEmpty: () => 'beta' })
    const box = screen.getByLabelText('Model')
    await user.click(box)
    expect(screen.getByText(/No models listed yet/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Refresh the model list' }))
    expect(onRefresh).toHaveBeenCalled()
    await user.clear(box)
    await user.tab()
    await user.tab()
    expect(box).toHaveValue('beta')
    expect(onCommit).toHaveBeenCalled()
  })

  it('[R-PROV-23] Up from nothing highlighted goes to the last entry, Down to the first, and Enter inside a form does not submit it', async () => {
    const submit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())
    const onChange = vi.fn()
    render(
      <form onSubmit={submit}>
        <ModelCombobox value="" options={['alpha', 'beta', 'gamma']} ariaLabel="Model" onChange={onChange} onCommit={() => {}} />
      </form>
    )
    const user = userEvent.setup()
    await user.click(screen.getByLabelText('Model'))
    await user.keyboard('{ArrowUp}')
    expect(screen.getByLabelText('Model')).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[2]!.id)
    await user.keyboard('{ArrowDown}')
    expect(screen.getByLabelText('Model')).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[0]!.id)
    await user.keyboard('{Enter}')
    expect(onChange).toHaveBeenLastCalledWith('alpha')
    await user.keyboard('{Enter}')
    expect(submit).not.toHaveBeenCalled()
  })
})
