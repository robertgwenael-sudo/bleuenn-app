'use client'
// Contrôle des surfaces : une ligne par planche, une colonne par semaine de la
// période affichée. Chaque case donne les m² libres au plus chargé de la semaine
// (rouge = dépassement, gris = pleine, vert = de la place).
import { Fragment } from 'react'
import type { Garden, PlantingFull } from '@/lib/types'
import { occupationParSemaine, type Intervalle } from '@/lib/domain'
import { cn } from '@/components/ui'
import { calculables } from './Occupation'

const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']
const fmt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',')

/** Numéro de semaine ISO d'un lundi AAAA-MM-JJ (calcul en UTC, sans horloge). */
function semaineIso(lundi: string): number {
  const d = new Date(`${lundi}T00:00:00Z`)
  const jeudi = new Date(d); jeudi.setUTCDate(d.getUTCDate() + 3)
  const debutAnnee = new Date(Date.UTC(jeudi.getUTCFullYear(), 0, 1))
  return Math.ceil(((jeudi.getTime() - debutAnnee.getTime()) / 86400000 + 1) / 7)
}

export function GrilleDisponibilite({ gardens, plantings, fenetre }: {
  gardens: Garden[]
  plantings: PlantingFull[]
  fenetre: Intervalle
}) {
  const lignes = gardens.map(g => ({
    g,
    planches: (g.planches || []).map((pl: { id: string; name: string; surface_m2: number }) => {
      let semaines: ReturnType<typeof occupationParSemaine> = []
      try {
        semaines = occupationParSemaine({ surface_m2: Number(pl.surface_m2) }, calculables(plantings.filter(p => p.planche_id === pl.id)), fenetre)
      } catch { semaines = [] }
      return { pl, semaines }
    }),
  }))
  const lundis = lignes.find(l => l.planches.some(p => p.semaines.length))?.planches.find(p => p.semaines.length)?.semaines.map(s => s.lundi) ?? []
  const nbConflits = lignes.reduce((n, l) => n + l.planches.filter(p => p.semaines.some(s => s.conflit)).length, 0)

  if (lundis.length === 0) return <p className="text-sm text-fg-muted">Aucune planche à afficher.</p>

  return (
    <div>
      <p className="mb-2 text-sm text-fg-muted">
        m² libres par planche, au plus chargé de chaque semaine.{' '}
        {nbConflits > 0
          ? <strong className="text-danger">{nbConflits} planche{nbConflits > 1 ? 's' : ''} en dépassement.</strong>
          : <strong className="text-primary">Aucun dépassement sur la période.</strong>}
      </p>
      <div className="overflow-x-auto rounded-card border border-border" role="region" aria-label="Disponibilité des surfaces par semaine" tabIndex={0}>
        <table className="border-collapse text-[0.65rem]">
          <thead>
            <tr className="bg-surface-2">
              <th className="sticky left-0 z-[2] bg-surface-2 px-2 py-1 text-left font-semibold">Planche</th>
              {lundis.map((l, i) => {
                const mois = Number(l.slice(5, 7)) - 1
                const nouveauMois = i === 0 || lundis[i - 1].slice(5, 7) !== l.slice(5, 7)
                return (
                  <th key={l} className={cn('min-w-[2.1rem] px-0.5 py-1 text-center font-normal text-fg-subtle', nouveauMois && 'border-l border-border')} title={`Semaine du ${l.slice(8, 10)}/${l.slice(5, 7)}/${l.slice(0, 4)}`}>
                    {nouveauMois && <div className="font-semibold text-fg-muted">{MOIS[mois]}</div>}
                    S{semaineIso(l)}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {lignes.map(({ g, planches }) => (
              <Fragment key={g.id}>
                <tr><th colSpan={lundis.length + 1} className="sticky left-0 bg-surface-3 px-2 py-1 text-left text-xs font-semibold">{g.name}</th></tr>
                {planches.map(({ pl, semaines }) => (
                  <tr key={pl.id}>
                    <th className="sticky left-0 z-[1] whitespace-nowrap bg-surface px-2 py-0.5 text-left font-medium">{pl.name} <span className="font-normal text-fg-subtle">({fmt(Number(pl.surface_m2))} m²)</span></th>
                    {semaines.map(s => {
                      const libre = Number(pl.surface_m2) - s.surface_max
                      const etat = s.conflit ? 'conflit' : libre <= 0.05 ? 'pleine' : s.surface_max > 0 ? 'partielle' : 'vide'
                      return (
                        <td key={s.lundi}
                          title={`${pl.name}, semaine du ${s.lundi.slice(8, 10)}/${s.lundi.slice(5, 7)} : ${fmt(s.surface_max)} m² occupés, ${s.conflit ? `${fmt(-libre)} m² en trop` : `${fmt(libre)} m² libres`}`}
                          className={cn('border border-surface px-0.5 py-0.5 text-center num',
                            etat === 'conflit' && 'bg-danger text-white font-semibold',
                            etat === 'pleine' && 'bg-surface-3 text-fg-subtle',
                            etat === 'partielle' && 'bg-primary-soft text-primary',
                            etat === 'vide' && 'bg-surface text-fg-subtle')}>
                          {s.conflit ? `−${fmt(-libre)}` : etat === 'pleine' ? '0' : fmt(libre)}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 flex flex-wrap gap-3 text-xs text-fg-muted">
        <span><span className="mr-1 inline-block h-2.5 w-4 rounded-sm bg-surface ring-1 ring-border" aria-hidden />vide</span>
        <span><span className="mr-1 inline-block h-2.5 w-4 rounded-sm bg-primary-soft" aria-hidden />place disponible</span>
        <span><span className="mr-1 inline-block h-2.5 w-4 rounded-sm bg-surface-3" aria-hidden />pleine</span>
        <span><span className="mr-1 inline-block h-2.5 w-4 rounded-sm bg-danger" aria-hidden />dépassement (m² en trop)</span>
      </p>
    </div>
  )
}
