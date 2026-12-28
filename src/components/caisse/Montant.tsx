'use client'
// Champ montant de la caisse : gros, clavier décimal, « € » à droite (mobile d'abord).
import { Input, Label } from '@/components/ui'
import { cn } from '@/components/ui/cn'

/** Champ montant : gros, clavier décimal, « € » à droite. */
export function Montant({ label, value, onChange, error, hint, grand, placeholder = '0,00', id, disabled }: {
  label: React.ReactNode; value: string; onChange: (v: string) => void; error?: string; hint?: React.ReactNode; grand?: boolean
  placeholder?: string; id: string; disabled?: boolean
}) {
  const aide = error ? `${id}-err` : hint ? `${id}-hint` : undefined
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input id={id} inputMode="decimal" autoComplete="off" placeholder={placeholder} value={value}
          aria-describedby={aide} aria-invalid={error ? true : undefined} disabled={disabled}
          onChange={e => onChange(e.target.value)}
          className={cn('num pr-9 text-right font-semibold', grand ? 'h-14 text-xl' : 'h-12 text-lg')} />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-fg-subtle" aria-hidden>€</span>
      </div>
      {error && <p id={`${id}-err`} className="mt-1.5 text-xs font-medium text-danger">{error}</p>}
      {!error && hint && <p id={`${id}-hint`} className="mt-1.5 text-xs text-fg-subtle">{hint}</p>}
    </div>
  )
}
