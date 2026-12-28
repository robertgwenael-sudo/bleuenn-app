// ============================================================
// Semaines de récolte et répartition du prévu : la règle UNIQUE
// ============================================================
// Utilisée par tous les écrans qui affichent des tiges ou un CA « par
// semaine » : Quoi semer et Vérification (colonnes P et S du tableur, via
// production.ts), Analytique, Calendrier, Prévu/réel, Disponibilité (via
// reel.ts et previsionnel.ts), tableau de bord.
//
//  1. Nombre de semaines de récolte = ARRONDI SUPÉRIEUR de jours de récolte
//     / 7, au moins une (règle Marine validée le 22/11/2026 : dahlia 75 j →
//     11 semaines).
//  2. Semaines où l'on compte des tiges, selon le type de culture (choix en
//     attente de validation, CLAUDE.md « Prévu réparti dans le temps ») :
//       * RR (récolte répétitive) : toutes les semaines ;
//       * MP (moyenne) : la PREMIÈRE MOITIÉ, arrondie au supérieur ;
//       * RU (récolte unique) : la première semaine seulement.
//  3. Chaque semaine retenue pèse autant ; les totaux (tiges, centimes) sont
//     répartis en entiers par plus forts restes, la somme tombe juste.
// ============================================================

import type { CultureType } from './types'

/** Semaines de récolte : arrondi supérieur de jours / 7, au moins 1. Jours ≥ 0. */
export function nombreSemainesDeRecolte(joursRecolte: number): number {
  if (!Number.isFinite(joursRecolte) || joursRecolte < 0) throw new Error(`Jours de récolte invalides : ${joursRecolte}`)
  return Math.max(1, Math.ceil(Math.round((joursRecolte / 7) * 1e6) / 1e6))
}

/** Les semaines (ou jours) qui portent des tiges, selon le type de culture. */
export function semainesSelonType<T>(type: CultureType | null | undefined, semaines: readonly T[]): T[] {
  switch (type) {
    case 'RR': return [...semaines]
    case 'RU': return semaines.slice(0, 1)
    case 'MP': return semaines.slice(0, Math.ceil(semaines.length / 2))
    default: throw new Error(`Type de culture inconnu : ${String(type)}`)
  }
}

/** Nombre de semaines qui portent des tiges, sur `n` semaines de récolte. */
export function nombreSemainesDeVente(type: CultureType | null | undefined, n: number): number {
  if (!Number.isInteger(n) || n < 1) throw new Error(`Nombre de semaines invalide : ${n}`)
  return semainesSelonType(type, Array.from({ length: n }, (_, i) => i)).length
}
