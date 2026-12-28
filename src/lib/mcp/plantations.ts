// ============================================================
// Plantations : description lisible et calculs partagés par les outils
// ============================================================

import {
  LIBELLE_CYCLE, caPrevuPlantation, cycleDe, estSansFin, periodeOccupation,
  type Centimes, type Intervalle, type PlantingOccupation,
} from '../domain'
import type { PlantingFull } from '../types'
import { compte, dateFR, emplacement, eurosBase, m2 } from './format'

/** Période d'occupation, ou null si les dates sont incomplètes (même règle que l'écran Jardins). */
export function periodeSure(p: PlantingOccupation): Intervalle | null {
  try { return periodeOccupation(p) } catch { return null }
}

/** Plantations dont les dates permettent un calcul d'occupation. */
export function calculables<T extends PlantingOccupation>(ps: T[]): T[] {
  return ps.filter(p => periodeSure(p) !== null)
}

/** Dates du cycle : « semis 01/03/2027 → plantation 22/03/2027 → récolte … → fin … ». */
export function datesPlantation(p: PlantingFull): string {
  const debut = p.achat_plant ? `plantation (plant acheté) ${dateFR(p.date_semis)}` : `semis ${dateFR(p.date_semis)}`
  const morceaux = [debut]
  if (!p.achat_plant && p.date_plantation && p.date_plantation !== p.date_semis) morceaux.push(`plantation ${dateFR(p.date_plantation)}`)
  if (p.date_recolte) morceaux.push(`1re récolte ${dateFR(p.date_recolte)}`)
  else morceaux.push('récolte non datée (début de floraison à renseigner au catalogue)')
  if (p.date_fin) morceaux.push(`fin ${dateFR(p.date_fin)}`)
  return morceaux.join(' → ')
}

/** Une ligne par plantation, avec son identifiant pour les outils d'écriture. */
export function lignePlantation(p: PlantingFull): string {
  const cycle = cycleDe(p)
  const parties = [
    `${p.culture_name}${cycle !== 'annuelle' ? ` (${LIBELLE_CYCLE[cycle].toLowerCase()})` : ''}`,
    emplacement(p),
    m2(p.surface_m2),
    datesPlantation(p),
  ]
  if (p.arrachee_le) parties.push(`arrachée le ${dateFR(p.arrachee_le)}`)
  else if (cycle === 'vivace') parties.push('en place')
  parties.push(`saison ${p.season_name ?? p.season_year ?? '?'}`)
  parties.push(`${compte(p.plants_count, 'plants')}, ${compte(p.tiges_estimees, 'tiges')}, revenu estimé ${eurosBase(p.revenu_estime)}`)
  return `- ${parties.join(' · ')} [id ${p.id}]`
}

/** Fiche détaillée (avant / après une écriture). */
export function fichePlantation(p: PlantingFull): string {
  const l = [
    `${p.culture_name} sur ${emplacement(p)}, ${m2(p.surface_m2)} (planche de ${m2(p.planche_m2)})`,
    `  ${datesPlantation(p)}`,
    `  saison : ${p.season_name ?? '?'} (${p.season_year ?? '?'})${p.achat_plant ? ' · plant acheté' : ''}${p.arrachee_le ? ` · arrachée le ${dateFR(p.arrachee_le)}` : ''}`,
    `  estimations : ${compte(p.plants_count, 'plants')}, ${compte(p.graines_necessaires, p.achat_plant ? 'plants à acheter' : 'graines')}, ${compte(p.tiges_estimees, 'tiges')}, revenu ${eurosBase(p.revenu_estime)}`,
  ]
  if (p.planting_notes) l.push(`  notes : ${p.planting_notes}`)
  l.push(`  id : ${p.id}`)
  return l.join('\n')
}

/** Résultat du CA prévu d'une liste : total en centimes et plantations non calculables. */
export interface CaPrevu {
  total: Centimes
  nonCalculables: { plantation: PlantingFull; raison: string }[]
}

/** CA prévu (même source que Prévu/réel et Analytique) ; jamais 0 € silencieux. */
export function caPrevuListe(plantings: PlantingFull[]): CaPrevu {
  let total = 0
  const nonCalculables: CaPrevu['nonCalculables'] = []
  for (const p of plantings) {
    try { total += caPrevuPlantation(p) } catch (e) { nonCalculables.push({ plantation: p, raison: (e as Error).message }) }
  }
  return { total, nonCalculables }
}

/** « (vivace en place) » plutôt qu'une date lointaine. */
export function finLisible(d: string): string {
  return estSansFin(d) ? 'en place, sans fin connue' : dateFR(d)
}
