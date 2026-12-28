// ============================================================
// Surfaces de la ferme : une seule façon de les additionner
// ============================================================
// Deux surfaces différentes existent et ne doivent jamais être confondues :
//  * la surface DÉCLARÉE d'un jardin (`gardens.surface_m2`), saisie à la
//    création, qui peut inclure allées et bordures ;
//  * la surface CULTIVABLE, somme des planches du jardin (`planches.surface_m2`),
//    la seule que remplissent les plantations et que somme le tableur.
// Le tableau de bord, l'écran Jardins et la Vérification affichent la
// surface des planches ; la surface déclarée n'apparaît qu'en regard.
// Calcul en centièmes de m² entiers : pas de bruit flottant dans le total.
// ============================================================

import { enCentiemes } from './montants'
import type { EurosNumeric } from './types'

export interface JardinSurfaces {
  surface_m2?: EurosNumeric | null
  planches?: { surface_m2?: EurosNumeric | null }[] | null
}

export interface Surfaces {
  /** Somme des planches, en m² (2 décimales au plus). */
  planches_m2: number
  /** Somme des surfaces déclarées des jardins, en m². */
  jardins_m2: number
  nb_planches: number
}

const centiemes = (v: EurosNumeric | null | undefined, quoi: string): number =>
  v === null || v === undefined || v === '' ? 0 : enCentiemes(v, quoi)

/** Surfaces d'un jardin : planches et surface déclarée. */
export function surfacesJardin(g: JardinSurfaces): Surfaces {
  const planches = g.planches ?? []
  const p = planches.reduce((t, pl) => t + centiemes(pl.surface_m2, 'Surface de planche'), 0)
  return { planches_m2: p / 100, jardins_m2: centiemes(g.surface_m2, 'Surface de jardin') / 100, nb_planches: planches.length }
}

/** Surfaces de la ferme : somme exacte des planches et des jardins. */
export function surfacesFerme(jardins: JardinSurfaces[]): Surfaces {
  let p = 0, j = 0, n = 0
  for (const g of jardins) {
    for (const pl of g.planches ?? []) p += centiemes(pl.surface_m2, 'Surface de planche')
    j += centiemes(g.surface_m2, 'Surface de jardin')
    n += (g.planches ?? []).length
  }
  return { planches_m2: p / 100, jardins_m2: j / 100, nb_planches: n }
}
