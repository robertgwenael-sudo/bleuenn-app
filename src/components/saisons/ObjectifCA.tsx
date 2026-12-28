'use client'
// Objectif de chiffre d'affaires de la saison : affiché, modifiable par la
// propriétaire, et « non renseigné » tant qu'il n'est pas saisi (jamais de
// valeur par défaut inventée).
import { useState } from 'react'
import { toast } from 'sonner'
import { Pencil } from 'lucide-react'
import { Button, Dialog, Field, Input } from '@/components/ui'
import { eurosEnCentimes, formatEuros } from '@/lib/domain/montants'

/** Objectif en centimes, ou null s'il n'est pas renseigné (null, 0 ou invalide). */
export function objectifCentimes(goal: unknown): number | null {
  const n = Number(goal)
  if (goal === null || goal === undefined || goal === '' || !Number.isFinite(n) || n <= 0) return null
  return eurosEnCentimes(String(goal))
}

/** Lit un montant saisi en euros (« 36 255 », « 36255,50 ») ; null si vide. */
export function lireMontant(saisie: string): number | null | 'invalide' {
  const t = saisie.trim().replace(/\s/g, '').replace(',', '.')
  if (t === '') return null
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return 'invalide'
  return eurosEnCentimes(t)
}

export function ModifierObjectif({ ctx, className }: { ctx: any; className?: string }) {
  const [ouvert, setOuvert] = useState(false)
  const [saisie, setSaisie] = useState('')
  const [enCours, setEnCours] = useState(false)
  const saison = ctx.activeSeason
  if (!saison || !ctx.updateSeasonGoal) return null
  const actuel = objectifCentimes(saison.revenue_goal)

  const ouvrir = () => { setSaisie(actuel === null ? '' : String(actuel / 100).replace('.', ',')); setOuvert(true) }
  const enregistrer = async () => {
    const v = lireMontant(saisie)
    if (v === 'invalide') { toast.error('Montant invalide', { description: 'Exemple : 36 255 ou 36255,50' }); return }
    setEnCours(true)
    try {
      if (await ctx.updateSeasonGoal(v)) {
        toast.success(v === null ? 'Objectif retiré' : `Objectif ${saison.name} : ${formatEuros(v)}`)
        setOuvert(false)
      }
    } finally { setEnCours(false) }
  }

  return (
    <>
      <Button variant="ghost" size="icon-sm" className={className} aria-label={`Modifier l’objectif de chiffre d’affaires ${saison.name}`} onClick={ouvrir}>
        <Pencil className="h-3.5 w-3.5" aria-hidden />
      </Button>
      <Dialog open={ouvert} onOpenChange={setOuvert} title={`Objectif de CA ${saison.name}`}
        description="Chiffre d’affaires visé sur l’année. Laissez vide pour « non renseigné ».">
        <div className="space-y-4">
          <Field label="Objectif (€)">
            <Input inputMode="decimal" value={saisie} onChange={e => setSaisie(e.target.value)} placeholder="Non renseigné" autoFocus />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOuvert(false)}>Annuler</Button>
            <Button onClick={enregistrer} disabled={enCours}>Enregistrer</Button>
          </div>
        </div>
      </Dialog>
    </>
  )
}
