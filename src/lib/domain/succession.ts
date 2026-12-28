// ============================================================
// Saisie du plan : succession (duplication d'une plantation) et
// surcharges propres à une plantation (prix par tige, rendement par plant).
// ============================================================
// Colonnes en base (001, utilisées par le trigger `calc_planting_dates` de
// 015 et la vue `plantings_full`) : `plantings.prix_override` (euros par
// tige, numeric) et `plantings.rendement_override` (tiges par plant,
// numeric). NULL = valeur du catalogue (`coalesce(override, catalogue)`).
// Une saisie vide remet donc NULL, jamais 0 : 0 serait lu « donnée
// manquante » par le trigger (nullif(…, 0)).
// ============================================================

import type { DateISO } from './types'
import { ajouterJours, estDateValide } from './dates'
import { centimesEnEuros, enCentiemes } from './montants'

/** Raccourcis de décalage proposés pour une succession, en semaines. */
export const RACCOURCIS_SEMAINES = [1, 2, 3, 4] as const

/**
 * Décalage proposé par défaut entre deux successions : la durée de récolte
 * de la culture, pour que la suivante entre en récolte quand la précédente
 * finit. `null` si la durée est inconnue (jamais devinée : l'écran demande
 * alors un décalage).
 */
export function decalageParDefaut(joursRecolte: number | string | null | undefined): number | null {
  if (joursRecolte === null || joursRecolte === undefined || joursRecolte === '') return null
  const n = Number(joursRecolte)
  return Number.isInteger(n) && n > 0 ? n : null
}

/** Date de semis de la succession : semis d'origine + décalage (jours). */
export function dateSuccession(dateSemis: DateISO, decalageJours: number): DateISO {
  if (!estDateValide(dateSemis)) throw new Error(`Date de semis invalide : ${String(dateSemis)}`)
  if (!Number.isInteger(decalageJours)) throw new Error(`Décalage non entier : ${decalageJours}`)
  return ajouterJours(dateSemis, decalageJours)
}

/** Décalage saisi en jours (entier, positif ou nul), sinon null. */
export function lireDecalage(saisie: string): number | null {
  const s = saisie.trim()
  if (!/^\d{1,4}$/.test(s)) return null
  return Number(s)
}

// ------------------------------------------------------------
// Surcharges : prix par tige, rendement par plant
// ------------------------------------------------------------

export type Surcharge =
  | { etat: 'catalogue' }
  | { etat: 'ok'; valeur: number }
  | { etat: 'invalide'; message: string }

const RE_DECIMAL_SAISI = /^\d*(?:[.,]\d*)?$/

/** Contrôle de forme d'une saisie décimale ; null si elle est lisible et non vide. */
function refusSaisie(s: string, maxDecimales: number, quoi: string): Surcharge | null {
  if (s === '') return { etat: 'catalogue' }
  if (!RE_DECIMAL_SAISI.test(s) || !/\d/.test(s)) return { etat: 'invalide', message: `${quoi} illisible` }
  const frac = (s.split(/[.,]/)[1] ?? '').replace(/0+$/, '')
  if (frac.length > maxDecimales) return { etat: 'invalide', message: `${quoi} : ${maxDecimales} décimales au plus` }
  return null
}

/**
 * Prix par tige propre à la plantation, en euros (2 décimales au plus,
 * converti par les centimes : aucun flottant de saisie). Vide = catalogue.
 * 0 est refusé : le trigger le lirait « prix manquant ».
 */
export function lirePrixPlantation(saisie: string): Surcharge {
  const s = saisie.replace(/\s/g, '')
  const refus = refusSaisie(s, 2, 'Prix')
  if (refus) return refus
  const c = enCentiemes(s, 'Prix')
  if (c <= 0) return { etat: 'invalide', message: 'Prix : supérieur à 0, ou vide pour le prix du catalogue' }
  return { etat: 'ok', valeur: centimesEnEuros(c) }
}

/**
 * Rendement par plant (tiges) propre à la plantation, 2 décimales au plus.
 * Vide = catalogue ; 0 refusé (lu « rendement manquant »).
 */
export function lireRendementPlantation(saisie: string): Surcharge {
  const s = saisie.replace(/\s/g, '')
  const refus = refusSaisie(s, 2, 'Rendement')
  if (refus) return refus
  const c = enCentiemes(s, 'Rendement')
  if (c <= 0) return { etat: 'invalide', message: 'Rendement : supérieur à 0, ou vide pour celui du catalogue' }
  return { etat: 'ok', valeur: c / 100 }
}

/** Valeur à écrire en base : null pour « catalogue ». Lève sur une saisie invalide. */
export function valeurSurcharge(s: Surcharge): number | null {
  if (s.etat === 'invalide') throw new Error(s.message)
  return s.etat === 'ok' ? s.valeur : null
}

/** Surcharge présente en base (ni null ni vide). */
export function aSurcharge(v: number | string | null | undefined): boolean {
  return v !== null && v !== undefined && v !== ''
}

/** Texte de pré-remplissage d'un champ de surcharge : « 0,8 », ou vide. */
export function texteSurcharge(v: number | string | null | undefined): string {
  if (!aSurcharge(v)) return ''
  const n = Number(v)
  if (!Number.isFinite(n)) return ''
  return String(v).replace('.', ',')
}

/** Badges de la liste : surcharges présentes sur une plantation. */
export function surchargesDe(p: { prix_override?: number | string | null; rendement_override?: number | string | null }): { prix: boolean; rendement: boolean } {
  return { prix: aSurcharge(p.prix_override), rendement: aSurcharge(p.rendement_override) }
}

// ------------------------------------------------------------
// Jours effectifs d'une plantation (comme le trigger et la vue)
// ------------------------------------------------------------

export interface JoursCatalogue {
  jours_cellule?: number | null
  jours_champ: number
  jours_recolte?: number | null
}

export interface JoursSurcharges {
  jours_cellule_override?: number | null
  jours_champ_override?: number | null
  jours_recolte_override?: number | null
}

/**
 * Jours en cellule / au champ / de récolte d'une plantation pour une
 * culture donnée, surcharges comprises : cellule = nullif(override, 0) sinon
 * catalogue (0 pour un plant acheté), champ = override sinon catalogue,
 * récolte = override sinon catalogue sinon 21 (valeur du trigger).
 * Sert quand la culture d'une plantation change avant l'enregistrement.
 */
export function joursEffectifs(cat: JoursCatalogue, o: JoursSurcharges, achatPlant: boolean): { jc: number; jch: number; jr: number } {
  const jc = achatPlant ? 0 : (o.jours_cellule_override ? Number(o.jours_cellule_override) : Number(cat.jours_cellule ?? 0))
  const jch = Number(o.jours_champ_override ?? cat.jours_champ)
  const jr = Number(o.jours_recolte_override ?? cat.jours_recolte ?? 21)
  return { jc, jch, jr }
}
