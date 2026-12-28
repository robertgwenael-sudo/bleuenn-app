// ============================================================
// Fin de marché (migration 017) : encaissements, TVA depuis le TTC,
// fond de caisse. Logique pure, montants en centimes entiers.
// ============================================================
// Le TTC encaissé est la vérité : la TVA s'en DÉDUIT, par taux, sur le
// total TTC de ce taux, puis HT = TTC − TVA (même calcul que la branche
// « fin de marché » de sales_set_total, 017) :
//   TVA du taux = round(TTC × taux / (10000 + taux)), au centime, moitié loin de zéro.
// Les taux viennent de `farm_vat_rates` (paramètre, points de base) :
// aucun taux n'est écrit ici.
//
// Fond de caisse :
//   espèces attendues = fond au départ + ventes en espèces ;
//   écart             = espèces comptées − espèces attendues
//                       (< 0 : manque, > 0 : excédent) ;
//   retrait           = espèces comptées − fond laissé (dépôt en banque).
// ============================================================

import { centimesEnEuros, diviserArrondi, eurosEnCentimes, verifierCentimes } from './montants'
import { verifierTaux, type TauxVentile } from './tva'
import type { Centimes, DateISO, EurosNumeric, PointsDeBase, SaleChannel } from './types'

export const MODES_PAIEMENT = ['especes', 'wero', 'cheque', 'autre'] as const
export type ModePaiement = (typeof MODES_PAIEMENT)[number]

export const LIBELLES_MODE: Record<ModePaiement, string> = {
  especes: 'Espèces',
  wero: 'Wero',
  cheque: 'Chèque',
  autre: 'Autre',
}

/** Ligne de `sessions_caisse` (017), montants en euros numeric comme en base. */
export interface SessionCaisse {
  id: string
  farm_id: string
  season_id: string
  sale_id: string
  date: DateISO
  channel: SaleChannel
  lieu: string
  fond_debut: EurosNumeric
  especes_comptees: EurosNumeric | null
  fond_fin: EurosNumeric | null
  retrait: EurosNumeric | null
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

/** Ligne de `encaissements` (017). */
export interface Encaissement {
  id: string
  session_id: string
  farm_id: string
  mode: ModePaiement
  libelle: string | null
  montant: EurosNumeric
}

/** Ligne de `caisse_tva` (017) : TTC par catégorie, taux figé. */
export interface CaisseTva {
  id: string
  session_id: string
  farm_id: string
  vat_rate_id: string | null
  libelle_tva: string
  taux_tva_pb: PointsDeBase
  montant_ttc: EurosNumeric
}

export type SessionComplete = SessionCaisse & { encaissements: Encaissement[]; tva: CaisseTva[] }

// ------------------------------------------------------------
// TVA depuis le TTC
// ------------------------------------------------------------

/** TVA contenue dans un montant TTC à un taux : round(TTC × taux / (10000 + taux)). */
export function tvaDepuisTtc(ttc: Centimes, pb: PointsDeBase): Centimes {
  verifierCentimes(ttc)
  verifierTaux(pb)
  return Number(diviserArrondi(BigInt(ttc) * BigInt(pb), BigInt(10000 + pb)))
}

export interface PartTtc {
  ttc: Centimes
  taux_pb: PointsDeBase
  libelle?: string | null
}

export interface TotauxDepuisTtc {
  total_ttc: Centimes
  total_tva: Centimes
  total_ht: Centimes
  /** Par taux croissant ; vide pour une ferme non assujettie. */
  ventilation: TauxVentile[]
}

/**
 * HT et TVA d'un encaissement TTC ventilé par taux. Le TTC n'est jamais
 * modifié : total_ttc = somme des parts. Ferme non assujettie : TVA nulle,
 * HT = TTC.
 */
export function ventilerDepuisTtc(parts: PartTtc[], assujettie: boolean): TotauxDepuisTtc {
  let total = 0
  for (const p of parts) {
    verifierCentimes(p.ttc)
    if (p.ttc < 0) throw new Error('Montant TTC négatif')
    total += p.ttc
  }
  if (!assujettie) return { total_ttc: total, total_tva: 0, total_ht: total, ventilation: [] }
  const parTaux = new Map<number, { ttc: number; libelles: string[] }>()
  for (const p of parts) {
    if (p.ttc === 0) continue
    verifierTaux(p.taux_pb)
    const acc = parTaux.get(p.taux_pb) ?? { ttc: 0, libelles: [] }
    acc.ttc += p.ttc
    const lib = p.libelle?.trim()
    if (lib && !acc.libelles.includes(lib)) acc.libelles.push(lib)
    parTaux.set(p.taux_pb, acc)
  }
  const ventilation = Array.from(parTaux.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([pb, a]) => {
      const tva = tvaDepuisTtc(a.ttc, pb)
      return { taux_pb: pb, libelle: a.libelles.join(' / '), base_ht: a.ttc - tva, tva, ttc: a.ttc }
    })
  const tva = ventilation.reduce((s, v) => s + v.tva, 0)
  return { total_ttc: total, total_tva: tva, total_ht: total - tva, ventilation }
}

// ------------------------------------------------------------
// Fond de caisse
// ------------------------------------------------------------

export interface BilanCaisse {
  /** Fond au départ + ventes en espèces. */
  attendues: Centimes
  /** Comptées − attendues ; null tant que les espèces ne sont pas comptées. */
  ecart: Centimes | null
  /** Comptées − fond laissé ; null si l'un manque. */
  retrait: Centimes | null
}

export function bilanCaisse(p: {
  fond_debut: Centimes
  ventes_especes: Centimes
  especes_comptees: Centimes | null
  fond_fin: Centimes | null
}): BilanCaisse {
  for (const v of [p.fond_debut, p.ventes_especes]) verifierCentimes(v)
  if (p.especes_comptees !== null) verifierCentimes(p.especes_comptees)
  if (p.fond_fin !== null) verifierCentimes(p.fond_fin)
  const attendues = p.fond_debut + p.ventes_especes
  return {
    attendues,
    ecart: p.especes_comptees === null ? null : p.especes_comptees - attendues,
    retrait: p.especes_comptees === null || p.fond_fin === null ? null : p.especes_comptees - p.fond_fin,
  }
}

export type SensEcart = 'juste' | 'manque' | 'excedent'

export function sensEcart(ecart: Centimes): SensEcart {
  return ecart === 0 ? 'juste' : ecart < 0 ? 'manque' : 'excedent'
}

/** Lieu comparable : espaces réduits, casse et accents ignorés. */
export function cleLieu(lieu: string): string {
  return lieu.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase()
}

export interface FondReporte {
  montant: Centimes
  date: DateISO
  lieu: string
  /** Vrai si le fond vient d'un autre lieu (aucune fin de marché à ce lieu). */
  autreLieu: boolean
}

/**
 * Fond au départ proposé : le fond laissé à la fin de la dernière session
 * du même lieu, antérieure à la date (ou du même jour, saisie plus tôt).
 * À défaut, celui de la dernière session de la ferme, signalé comme venant
 * d'un autre lieu (une seule caisse pour tous les marchés, à confirmer).
 * Null s'il n'y a rien à reporter.
 */
export function fondReporte(
  sessions: Pick<SessionCaisse, 'id' | 'date' | 'lieu' | 'fond_fin' | 'created_at'>[],
  lieu: string,
  date: DateISO,
  exclure?: string | null,
): FondReporte | null {
  const avant = sessions
    .filter(s => s.id !== exclure && s.fond_fin !== null && s.date <= date)
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))
  const cle = cleLieu(lieu)
  const meme = cle ? avant.find(s => cleLieu(s.lieu) === cle) : undefined
  const s = meme ?? avant[0]
  if (!s) return null
  return { montant: eurosEnCentimes(s.fond_fin as EurosNumeric), date: s.date, lieu: s.lieu, autreLieu: !meme }
}

// ------------------------------------------------------------
// Lecture d'une session et totaux
// ------------------------------------------------------------

export type ParMode = Record<ModePaiement, Centimes>

export const parModeVide = (): ParMode => ({ especes: 0, wero: 0, cheque: 0, autre: 0 })

export function encaissementsParMode(enc: Pick<Encaissement, 'mode' | 'montant'>[]): ParMode {
  const r = parModeVide()
  for (const e of enc) {
    if (!(MODES_PAIEMENT as readonly string[]).includes(e.mode)) throw new Error(`Moyen de paiement inconnu : ${e.mode}`)
    r[e.mode] += eurosEnCentimes(e.montant)
  }
  return r
}

export const totalParMode = (m: ParMode): Centimes => MODES_PAIEMENT.reduce((s, k) => s + m[k], 0)

export interface LectureSession {
  parMode: ParMode
  total_ttc: Centimes
  totaux: TotauxDepuisTtc
  bilan: BilanCaisse
  fond_debut: Centimes
  especes_comptees: Centimes | null
  fond_fin: Centimes | null
  libelleAutre: string | null
}

/**
 * Tout ce qu'affiche une ligne d'historique, calculé depuis la base. La
 * ventilation n'existe que si la ferme était assujettie le jour de la vente
 * (somme = total, contrôlé en base) ; sans elle, TVA nulle et HT = TTC.
 */
export function lireSession(s: SessionComplete): LectureSession {
  const parMode = encaissementsParMode(s.encaissements)
  const total = totalParMode(parMode)
  const parts = s.tva.map(t => ({ ttc: eurosEnCentimes(t.montant_ttc), taux_pb: t.taux_tva_pb, libelle: t.libelle_tva }))
  const totaux = parts.length > 0 ? ventilerDepuisTtc(parts, true) : ventilerDepuisTtc([{ ttc: total, taux_pb: 0 }], false)
  if (totaux.total_ttc !== total) throw new Error(`Fin de marché du ${s.date} : ventilation TVA différente du total encaissé`)
  const fond_debut = eurosEnCentimes(s.fond_debut)
  const especes_comptees = s.especes_comptees === null ? null : eurosEnCentimes(s.especes_comptees)
  const fond_fin = s.fond_fin === null ? null : eurosEnCentimes(s.fond_fin)
  return {
    parMode, total_ttc: total, totaux, fond_debut, especes_comptees, fond_fin,
    bilan: bilanCaisse({ fond_debut, ventes_especes: parMode.especes, especes_comptees, fond_fin }),
    libelleAutre: s.encaissements.find(e => e.mode === 'autre')?.libelle ?? null,
  }
}

export interface TotauxMois {
  mois: string
  nb: number
  parMode: ParMode
  total_ttc: Centimes
  total_ht: Centimes
  total_tva: Centimes
  /** Somme des écarts connus (sessions comptées). */
  ecart: Centimes
  retrait: Centimes
}

/** Totaux par mois (AAAA-MM), du plus récent au plus ancien. */
export function totauxParMois(sessions: SessionComplete[]): TotauxMois[] {
  const m = new Map<string, TotauxMois>()
  for (const s of sessions) {
    const mois = s.date.slice(0, 7)
    const l = lireSession(s)
    const t = m.get(mois) ?? { mois, nb: 0, parMode: parModeVide(), total_ttc: 0, total_ht: 0, total_tva: 0, ecart: 0, retrait: 0 }
    t.nb += 1
    for (const k of MODES_PAIEMENT) t.parMode[k] += l.parMode[k]
    t.total_ttc += l.total_ttc
    t.total_ht += l.totaux.total_ht
    t.total_tva += l.totaux.total_tva
    t.ecart += l.bilan.ecart ?? 0
    t.retrait += l.bilan.retrait ?? 0
    m.set(mois, t)
  }
  return Array.from(m.values()).sort((a, b) => b.mois.localeCompare(a.mois))
}

// ------------------------------------------------------------
// Saisie
// ------------------------------------------------------------

/** Champs du formulaire, en texte (virgule acceptée). */
export interface SaisieFinDeMarche {
  date: DateISO
  channel: SaleChannel
  lieu: string
  especes: string
  wero: string
  cheque: string
  autre: string
  libelleAutre: string
  /** TTC « dont compositions / bouquets » (taux de la catégorie travaillée). */
  compositions: string
  fond_debut: string
  especes_comptees: string
  fond_fin: string
  notes: string
}

/** Montant saisi → centimes ; '' → null ; illisible ou négatif → 'invalide'. */
export function lireMontantSaisi(v: string): Centimes | null | 'invalide' {
  const t = v.replace(/\s/g, '').replace(/€/g, '')
  if (!t) return null
  if (!/^\d+(?:[.,]\d{0,2})?$/.test(t)) return 'invalide'
  return eurosEnCentimes(t)
}

export interface TauxCaisse {
  /** Catégorie « non travaillée » : reçoit tout ce qui n'est pas composition. */
  defaut: { id: string; taux_pb: PointsDeBase; libelle: string } | null
  /** Catégorie « travaillée » : compositions et bouquets. */
  compositions: { id: string; taux_pb: PointsDeBase; libelle: string } | null
}

export interface AnalyseSaisie {
  erreurs: Partial<Record<keyof SaisieFinDeMarche | 'total', string>>
  parMode: ParMode
  total_ttc: Centimes
  compositions: Centimes
  totaux: TotauxDepuisTtc | null
  bilan: BilanCaisse
  /** Prêt à envoyer à enregistrer_fin_de_marche (montants en centimes). */
  valide: boolean
}

/** Contrôle et calculs en direct de la saisie (mêmes refus que la base). */
export function analyserSaisie(s: SaisieFinDeMarche, taux: TauxCaisse, assujettie: boolean): AnalyseSaisie {
  const erreurs: AnalyseSaisie['erreurs'] = {}
  const lu = (k: keyof SaisieFinDeMarche): Centimes | null => {
    const v = lireMontantSaisi(s[k] as string)
    if (v === 'invalide') { erreurs[k] = 'Montant illisible'; return null }
    return v
  }
  const parMode = parModeVide()
  for (const k of MODES_PAIEMENT) parMode[k] = lu(k) ?? 0
  const total = totalParMode(parMode)
  const compositions = lu('compositions') ?? 0
  const fond_debut = lu('fond_debut') ?? 0
  const comptees = lu('especes_comptees')
  const fond_fin = lu('fond_fin')

  if (!s.date) erreurs.date = 'Date requise'
  if (!s.lieu.trim()) erreurs.lieu = 'Lieu requis'
  const modeIllisible = MODES_PAIEMENT.some(k => erreurs[k])
  if (total <= 0 && !modeIllisible) erreurs.total = 'Saisissez au moins un encaissement'
  if (s.libelleAutre.trim().length > 80) erreurs.libelleAutre = '80 caractères au plus'
  if (fond_fin !== null && comptees === null) erreurs.especes_comptees = 'Comptez les espèces avant d’indiquer le fond laissé'
  if (fond_fin !== null && comptees !== null && fond_fin > comptees) erreurs.fond_fin = 'Plus que les espèces comptées'

  let totaux: TotauxDepuisTtc | null = null
  if (assujettie) {
    if (compositions > total) erreurs.compositions = 'Plus que le total encaissé'
    else if (compositions > 0 && !taux.compositions) erreurs.compositions = 'Aucun taux « fleur travaillée » actif dans les réglages'
    else if (total - compositions > 0 && !taux.defaut) erreurs.total = 'Aucun taux « fleur non travaillée » actif dans les réglages'
    else totaux = ventilerDepuisTtc([
      ...(taux.defaut ? [{ ttc: total - compositions, taux_pb: taux.defaut.taux_pb, libelle: taux.defaut.libelle }] : []),
      ...(taux.compositions && compositions > 0 ? [{ ttc: compositions, taux_pb: taux.compositions.taux_pb, libelle: taux.compositions.libelle }] : []),
    ], true)
  } else {
    totaux = ventilerDepuisTtc([{ ttc: total, taux_pb: 0 }], false)
  }

  return {
    erreurs, parMode, total_ttc: total, compositions, totaux,
    bilan: bilanCaisse({ fond_debut, ventes_especes: parMode.especes, especes_comptees: comptees, fond_fin }),
    valide: Object.keys(erreurs).length === 0,
  }
}

/** Corps de l'appel `enregistrer_fin_de_marche` (montants en euros, depuis les centimes). */
export function payloadFinDeMarche(
  s: SaisieFinDeMarche,
  a: AnalyseSaisie,
  ctx: { farm_id: string; season_id: string | null; id?: string | null; taux: TauxCaisse; assujettie: boolean },
): Record<string, unknown> {
  if (!a.valide) throw new Error('Saisie incomplète')
  const euros = centimesEnEuros
  const lu = (v: string) => { const c = lireMontantSaisi(v); return c === null || c === 'invalide' ? null : euros(c) }
  const encaissements = MODES_PAIEMENT.filter(k => a.parMode[k] > 0).map(k => ({
    mode: k, montant: euros(a.parMode[k]), ...(k === 'autre' && s.libelleAutre.trim() ? { libelle: s.libelleAutre.trim() } : {}),
  }))
  const tva = ctx.assujettie ? [
    ...(ctx.taux.defaut && a.total_ttc - a.compositions > 0 ? [{ vat_rate_id: ctx.taux.defaut.id, montant: euros(a.total_ttc - a.compositions) }] : []),
    ...(ctx.taux.compositions && a.compositions > 0 ? [{ vat_rate_id: ctx.taux.compositions.id, montant: euros(a.compositions) }] : []),
  ] : []
  return {
    ...(ctx.id ? { id: ctx.id } : {}),
    farm_id: ctx.farm_id, season_id: ctx.season_id, date: s.date, channel: s.channel, lieu: s.lieu.trim(),
    notes: s.notes.trim() || null,
    fond_debut: lu(s.fond_debut) ?? 0, especes_comptees: lu(s.especes_comptees), fond_fin: lu(s.fond_fin),
    encaissements, tva,
  }
}

/** Champs du formulaire depuis une session enregistrée (pour la modifier). */
export function saisieDepuisSession(s: SessionComplete, tauxCompositionsPb: PointsDeBase | null): SaisieFinDeMarche {
  const txt = (v: EurosNumeric | null | undefined) => v === null || v === undefined ? '' : formatSaisie(eurosEnCentimes(v))
  const parMode = encaissementsParMode(s.encaissements)
  const compo = tauxCompositionsPb === null ? 0
    : s.tva.filter(t => t.taux_tva_pb === tauxCompositionsPb).reduce((x, t) => x + eurosEnCentimes(t.montant_ttc), 0)
  return {
    date: s.date, channel: s.channel, lieu: s.lieu,
    especes: parMode.especes ? formatSaisie(parMode.especes) : '',
    wero: parMode.wero ? formatSaisie(parMode.wero) : '',
    cheque: parMode.cheque ? formatSaisie(parMode.cheque) : '',
    autre: parMode.autre ? formatSaisie(parMode.autre) : '',
    libelleAutre: s.encaissements.find(e => e.mode === 'autre')?.libelle ?? '',
    compositions: compo ? formatSaisie(compo) : '',
    fond_debut: txt(s.fond_debut), especes_comptees: txt(s.especes_comptees), fond_fin: txt(s.fond_fin),
    notes: s.notes ?? '',
  }
}

/** Centimes → « 12,50 » pour pré-remplir un champ. */
export function formatSaisie(c: Centimes): string {
  verifierCentimes(c)
  const neg = c < 0
  const a = Math.abs(c)
  return `${neg ? '-' : ''}${Math.floor(a / 100)},${String(a % 100).padStart(2, '0')}`
}

/** Lieux déjà utilisés, du plus récent au plus ancien, sans doublon (casse et accents ignorés). */
export function lieuxConnus(sources: { lieu: string | null | undefined; date: DateISO }[]): string[] {
  const vus = new Map<string, { lieu: string; date: string }>()
  for (const s of sources) {
    const lieu = s.lieu?.trim()
    if (!lieu) continue
    const k = cleLieu(lieu)
    const v = vus.get(k)
    if (!v || s.date > v.date) vus.set(k, { lieu, date: s.date })
  }
  return Array.from(vus.values()).sort((a, b) => b.date.localeCompare(a.date) || a.lieu.localeCompare(b.lieu, 'fr')).map(v => v.lieu)
}
