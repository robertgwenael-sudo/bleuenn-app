// ============================================================
// Mise en forme des réponses MCP (texte lisible, en français)
// ============================================================
// Montants : toujours des centimes entiers, formatés par `formatEuros`
// (montants.ts). Une valeur absente s'écrit « non calculable », jamais 0.
// ============================================================

import { eurosEnCentimes, formatEuros, type EurosNumeric } from '../domain'

/** « 15/03/2027 » ; « — » si absente. */
export function dateFR(d: string | null | undefined): string {
  if (!d) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : d
}

/** « 15/03 » (sans l'année). */
export function jourMoisFR(d: string): string {
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`
}

/** Nombre décimal à la française, au dixième près au plus (surfaces). */
export function nombreFR(n: number, decimales = 1): string {
  if (!Number.isFinite(n)) return '—'
  const f = 10 ** decimales
  const arrondi = Math.round(n * f) / f
  const [ent, dec] = String(Math.abs(arrondi)).split('.')
  const milliers = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f')
  return `${arrondi < 0 ? '−' : ''}${milliers}${dec ? `,${dec}` : ''}`
}

/** « 12,5 m² ». */
export function m2(n: number | string | null | undefined): string {
  if (n === null || n === undefined || n === '') return '— m²'
  return `${nombreFR(Number(n))} m²`
}

/** Compte entier (« 2 300 tiges ») ; « non calculable » si absent. */
export function compte(n: number | string | null | undefined, unite: string): string {
  if (n === null || n === undefined || n === '' || !Number.isFinite(Number(n))) return `${unite} non calculable`
  return `${nombreFR(Math.round(Number(n)), 0)} ${unite}`
}

/** Montant en euros stocké en base (`numeric`) → « 1 234,50 € », via les centimes. */
export function eurosBase(v: EurosNumeric | null | undefined): string {
  if (v === null || v === undefined || v === '') return 'non calculable'
  return formatEuros(eurosEnCentimes(v))
}

/** Libellé « Jardin / Planche ». */
export function emplacement(p: { garden_name?: string | null; planche_name?: string | null }): string {
  return `${p.garden_name ?? '?'} / ${p.planche_name ?? '?'}`
}

/** Pluriel simple : « 1 plantation », « 3 plantations ». */
export function pluriel(n: number, mot: string, motPluriel = `${mot}s`): string {
  return `${n} ${n > 1 ? motPluriel : mot}`
}

/** Normalise un libellé pour comparer (casse, accents, espaces). */
export function normaliser(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Contient, sans casse ni accents. */
export function contient(texte: string | null | undefined, recherche: string): boolean {
  return normaliser(texte ?? '').includes(normaliser(recherche))
}

/** « 2027 » si le nom est l'année, sinon « Plan Marine (2027) ». */
export function nomSaison(s: { name: string; year: number }): string {
  return s.name.trim() === String(s.year) ? String(s.year) : `${s.name} (${s.year})`
}
