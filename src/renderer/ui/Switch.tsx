import { useId } from 'react'

/** The one on/off control: a pill switch with its label beside it. */
export function Switch({ checked, onChange, label, title, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: React.ReactNode; title?: string; disabled?: boolean }) {
  const id = useId()
  return (
    <label htmlFor={id} className={`inline-flex items-center gap-1.5 text-meta text-fg-2 select-none ${disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'}`} title={title}>
      <input id={id} type="checkbox" role="switch" className="l-switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

/** A pill that stays pressed while its filter is on. */
export function FilterPill({ pressed, onClick, children, title }: { pressed: boolean; onClick: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button type="button" className="l-pill" aria-pressed={pressed} title={title} onClick={onClick}>
      {children}
    </button>
  )
}
