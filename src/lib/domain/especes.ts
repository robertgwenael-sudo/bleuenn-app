// ============================================================
// Espèces (migration 018) : où est l'argent liquide, dépôts en banque,
// mouvements de caisse. Logique pure, montants en centimes entiers.
// ============================================================
// Une seule caisse pour tous les marchés (validé). Trois endroits :
//   dans la caisse    = fond laissé à la dernière fin de marché comptée
//                       + apports − sorties datés après elle ;
//   retiré, à déposer = retraits de fin de marché qu'aucun dépôt ne couvre ;
//   déposé en banque  = somme des dépôts.
// Écart d'un dépôt = montant déposé − retraits couverts (> 0 : Marine a
// déposé plus que les retraits, < 0 : moins).
//
// Fond au départ proposé à une fin de marché :
//   fond laissé à la fin de marché précédente (fondReporte, 017)
//   + apports − sorties datés APRÈS cette fin de marché et au plus tard le
//   jour du marché. Un mouvement daté du jour d'une fin de marché est réputé
//   fait avant la fin de ce marché : il compte pour lui, pas pour le suivant.
// ============================================================

import { fondReporte, lireMontantSaisi, type FondReporte, type SessionCaisse } from './caisse'
import { centimesEnEuros, eurosEnCentimes, verifierCentimes } from './montants'
import type { Centimes, DateISO, EurosNumeric } from './types'

/** Ligne de `depots_especes` (018). */
export interface DepotEspeces {
  id: string
  farm_id: string
  date: DateISO
  montant: EurosNumeric
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

/** Ligne de `depot_retraits` (018) : retrait d'une fin de marché couvert par un dépôt. */
export interface DepotRetrait {
  depot_id: string
  session_id: string
  farm_id: string
}

export const SENS_MOUVEMENT = ['apport', 'sortie'] as const
export type SensMouvement = (typeof SENS_MOUVEMENT)[number]

export const LIBELLES_SENS: Record<SensMouvement, string> = {
  apport: 'Apport au fond de caisse',
  sortie: 'Sortie de caisse',
}

/** Ligne de `mouvements_caisse` (018). */
export interface MouvementCaisse {
  id: string
  farm_id: string
  date: DateISO
  sens: SensMouvement
  montant: EurosNumeric
  libelle: string
  created_by: string | null
  created_at: string
  updated_at: string
}

/** Ce que le domaine lit d'une fin de marché. */
export type SessionEspeces = Pick<SessionCaisse, 'id' | 'date' | 'lieu' | 'especes_comptees' | 'fond_fin' | 'created_at'>

const parDateCroissante = <T extends { date: DateISO; created_at: string; id: string }>(a: T, b: T) =>
  a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)

/** Retrait d'une fin de marché = comptées − fond laissé ; null si l'un manque. */
export function retraitDe(s: Pick<SessionCaisse, 'especes_comptees' | 'fond_fin'>): Centimes | null {
  if (s.especes_comptees === null || s.fond_fin === null) return null
  return eurosEnCentimes(s.especes_comptees) - eurosEnCentimes(s.fond_fin)
}

/** Effet d'un mouvement sur la caisse : + apport, − sortie. */
export function effetMouvement(m: Pick<MouvementCaisse, 'sens' | 'montant'>): Centimes {
  const c = eurosEnCentimes(m.montant)
  if (c <= 0) throw new Error(`Mouvement de caisse de montant invalide : ${m.montant}`)
  if (m.sens === 'apport') return c
  if (m.sens === 'sortie') return -c
  throw new Error(`Sens de mouvement inconnu : ${String(m.sens)}`)
}

// ------------------------------------------------------------
// Fond au départ proposé, espèces dans la caisse
// ------------------------------------------------------------

export interface FondPropose {
  /** Fond reporté + apports − sorties. Peut être négatif (sorties à vérifier). */
  montant: Centimes
  /** Dernière fin de marché comptée avant la date ; null : aucune, on part de 0. */
  base: FondReporte | null
  /** Mouvements pris en compte, du plus ancien au plus récent. */
  mouvements: MouvementCaisse[]
  apports: Centimes
  sorties: Centimes
  /** Fins de marché postérieures à la base dont le fond laissé n'est pas saisi : montant incertain. */
  nonComptees: number
}

/**
 * Fond au départ proposé pour une fin de marché à `date` (ou espèces dans
 * la caisse ce jour-là). Null s'il n'y a ni fond à reporter ni mouvement.
 * `exclure` : la fin de marché en cours de modification.
 */
export function fondPropose(
  sessions: SessionEspeces[],
  mouvements: MouvementCaisse[],
  lieu: string,
  date: DateISO,
  exclure?: string | null,
): FondPropose | null {
  const base = fondReporte(sessions, lieu, date, exclure)
  const retenus = mouvements
    .filter(m => m.date <= date && (base === null || m.date > base.date))
    .sort(parDateCroissante)
  if (base === null && retenus.length === 0) return null
  let apports = 0
  let sorties = 0
  for (const m of retenus) {
    const e = effetMouvement(m)
    if (e > 0) apports += e
    else sorties -= e
  }
  const nonComptees = sessions.filter(s => s.id !== exclure && s.fond_fin === null && s.date <= date
    && (base === null || s.date > base.date)).length
  return { montant: (base?.montant ?? 0) + apports - sorties, base, mouvements: retenus, apports, sorties, nonComptees }
}

// ------------------------------------------------------------
// Retraits et dépôts
// ------------------------------------------------------------

export interface RetraitADeposer<S extends SessionEspeces = SessionEspeces> {
  session: S
  montant: Centimes
}

/**
 * Retraits positifs qu'aucun dépôt ne couvre, du plus ancien au plus récent.
 * `depot` : le dépôt en cours de modification (ses retraits restent proposés) ;
 * `jusquau` : retraits datés au plus tard ce jour (un dépôt ne couvre pas un marché postérieur).
 */
export function retraitsADeposer<S extends SessionEspeces>(
  sessions: S[],
  couvertures: Pick<DepotRetrait, 'session_id' | 'depot_id'>[],
  opts: { depot?: string | null; jusquau?: DateISO | null } = {},
): RetraitADeposer<S>[] {
  const couverts = new Set(couvertures.filter(c => c.depot_id !== opts.depot).map(c => c.session_id))
  const out: RetraitADeposer<S>[] = []
  for (const s of [...sessions].sort(parDateCroissante)) {
    if (couverts.has(s.id)) continue
    if (opts.jusquau && s.date > opts.jusquau) continue
    const r = retraitDe(s)
    if (r !== null && r > 0) out.push({ session: s, montant: r })
  }
  return out
}

/** Écart d'un dépôt : montant déposé − retraits couverts. */
export function ecartDepot(montant: Centimes, couverts: Centimes[]): Centimes {
  verifierCentimes(montant)
  return montant - couverts.reduce((s, c) => { verifierCentimes(c); return s + c }, 0)
}

export interface LectureDepot<S extends SessionEspeces = SessionEspeces> {
  depot: DepotEspeces
  montant: Centimes
  /** Retraits couverts, du plus ancien au plus récent. */
  retraits: RetraitADeposer<S>[]
  couvert: Centimes
  ecart: Centimes
}

/** Dépôts avec leurs retraits couverts et leur écart, du plus récent au plus ancien. */
export function lireDepots<S extends SessionEspeces>(
  depots: DepotEspeces[], couvertures: Pick<DepotRetrait, 'session_id' | 'depot_id'>[], sessions: S[],
): LectureDepot<S>[] {
  const parId = new Map(sessions.map(s => [s.id, s]))
  return [...depots].sort((a, b) => parDateCroissante(b, a)).map(d => {
    const retraits = couvertures.filter(c => c.depot_id === d.id).map(c => {
      const s = parId.get(c.session_id)
      if (!s) throw new Error(`Dépôt du ${d.date} : fin de marché ${c.session_id} introuvable`)
      const r = retraitDe(s)
      if (r === null) throw new Error(`Dépôt du ${d.date} : la fin de marché du ${s.date} n'a pas de retrait`)
      return { session: s, montant: r }
    }).sort((a, b) => parDateCroissante(a.session, b.session))
    const montant = eurosEnCentimes(d.montant)
    const couvert = retraits.reduce((x, r) => x + r.montant, 0)
    return { depot: d, montant, retraits, couvert, ecart: montant - couvert }
  })
}

export interface OuSontLesEspeces<S extends SessionEspeces = SessionEspeces> {
  /** Dans la caisse ; null : rien à reporter ni mouvement (0 € sans fin de marché comptée). */
  caisse: FondPropose | null
  aDeposer: { montant: Centimes; retraits: RetraitADeposer<S>[] }
  depose: { montant: Centimes; nb: number }
  /** Somme des écarts de dépôt (déposé − retraits couverts). */
  ecartDepots: Centimes
}

/** Les trois endroits de l'argent liquide, au jour `date`. */
export function ouSontLesEspeces<S extends SessionEspeces>(a: {
  sessions: S[]; depots: DepotEspeces[]; couvertures: DepotRetrait[]; mouvements: MouvementCaisse[]; date: DateISO
}): OuSontLesEspeces<S> {
  const retraits = retraitsADeposer(a.sessions, a.couvertures)
  const lus = lireDepots(a.depots, a.couvertures, a.sessions)
  return {
    caisse: fondPropose(a.sessions, a.mouvements, '', a.date),
    aDeposer: { montant: retraits.reduce((s, r) => s + r.montant, 0), retraits },
    depose: { montant: lus.reduce((s, d) => s + d.montant, 0), nb: lus.length },
    ecartDepots: lus.reduce((s, d) => s + d.ecart, 0),
  }
}

// ------------------------------------------------------------
// Saisie
// ------------------------------------------------------------

export interface SaisieDepot {
  date: DateISO
  montant: string
  notes: string
  /** Fins de marché dont le retrait est déposé. */
  sessions: string[]
}

export interface AnalyseDepot {
  erreurs: Partial<Record<keyof SaisieDepot, string>>
  montant: Centimes | null
  couvert: Centimes
  /** Montant − couvert ; null tant que le montant n'est pas lisible. */
  ecart: Centimes | null
  valide: boolean
}

/** Contrôles de la saisie d'un dépôt (mêmes refus que enregistrer_depot). */
export function analyserDepot(s: SaisieDepot, disponibles: RetraitADeposer[]): AnalyseDepot {
  const erreurs: AnalyseDepot['erreurs'] = {}
  const lu = lireMontantSaisi(s.montant)
  const montant = typeof lu === 'number' ? lu : null
  if (lu === 'invalide') erreurs.montant = 'Montant illisible'
  else if (lu === null || lu <= 0) erreurs.montant = 'Montant déposé requis'
  if (!s.date) erreurs.date = 'Date requise'
  const parId = new Map(disponibles.map(r => [r.session.id, r]))
  const choisis = s.sessions.map(id => parId.get(id))
  if (s.sessions.length === 0) erreurs.sessions = 'Choisissez au moins un retrait'
  else if (choisis.some(r => !r)) erreurs.sessions = 'Retrait déjà déposé ou introuvable'
  else if (s.date && choisis.some(r => r!.session.date > s.date)) erreurs.sessions = 'Un marché coché est postérieur au dépôt'
  if (s.notes.trim().length > 500) erreurs.notes = '500 caractères au plus'
  const couvert = choisis.reduce((x, r) => x + (r?.montant ?? 0), 0)
  return { erreurs, montant, couvert, ecart: montant === null ? null : montant - couvert, valide: Object.keys(erreurs).length === 0 }
}

/** Corps de l'appel `enregistrer_depot`. */
export function payloadDepot(s: SaisieDepot, a: AnalyseDepot, ctx: { farm_id: string; id?: string | null }): Record<string, unknown> {
  if (!a.valide || a.montant === null) throw new Error('Saisie du dépôt incomplète')
  return {
    ...(ctx.id ? { id: ctx.id } : {}),
    farm_id: ctx.farm_id, date: s.date, montant: centimesEnEuros(a.montant), notes: s.notes.trim() || null, sessions: s.sessions,
  }
}

export interface SaisieMouvement {
  date: DateISO
  sens: SensMouvement
  montant: string
  libelle: string
}

export interface AnalyseMouvement {
  erreurs: Partial<Record<keyof SaisieMouvement, string>>
  montant: Centimes | null
  valide: boolean
}

export function analyserMouvement(s: SaisieMouvement): AnalyseMouvement {
  const erreurs: AnalyseMouvement['erreurs'] = {}
  const lu = lireMontantSaisi(s.montant)
  if (lu === 'invalide') erreurs.montant = 'Montant illisible'
  else if (lu === null || lu <= 0) erreurs.montant = 'Montant requis'
  if (!s.date) erreurs.date = 'Date requise'
  if (!(SENS_MOUVEMENT as readonly string[]).includes(s.sens)) erreurs.sens = 'Apport ou sortie'
  const lib = s.libelle.trim()
  if (!lib) erreurs.libelle = 'Libellé requis'
  else if (lib.length > 120) erreurs.libelle = '120 caractères au plus'
  return { erreurs, montant: typeof lu === 'number' ? lu : null, valide: Object.keys(erreurs).length === 0 }
}

/** Corps de l'appel `enregistrer_mouvement_caisse`. */
export function payloadMouvement(s: SaisieMouvement, a: AnalyseMouvement, ctx: { farm_id: string; id?: string | null }): Record<string, unknown> {
  if (!a.valide || a.montant === null) throw new Error('Saisie du mouvement incomplète')
  return {
    ...(ctx.id ? { id: ctx.id } : {}),
    farm_id: ctx.farm_id, date: s.date, sens: s.sens, montant: centimesEnEuros(a.montant), libelle: s.libelle.trim(),
  }
}

// ------------------------------------------------------------
// Registre des espèces (export)
// ------------------------------------------------------------

export type OperationEspeces = 'fin_de_marche' | 'apport' | 'sortie' | 'depot'

export const LIBELLES_OPERATION: Record<OperationEspeces, string> = {
  fin_de_marche: 'Retrait de fin de marché',
  apport: LIBELLES_SENS.apport,
  sortie: LIBELLES_SENS.sortie,
  depot: 'Dépôt en banque',
}

export interface LigneRegistre {
  date: DateISO
  operation: OperationEspeces
  libelle: string
  /** Effet sur la caisse (apport +, sortie −) ; null pour les autres opérations. */
  caisse: Centimes | null
  /** Retiré de la caisse à la fin du marché. */
  retire: Centimes | null
  /** Déposé en banque. */
  depose: Centimes | null
  /** Pour un dépôt : retraits couverts et écart. */
  couvert: Centimes | null
  ecart: Centimes | null
  /** Pour un retrait : date du dépôt qui le couvre. */
  deposeLe: DateISO | null
  notes: string | null
}

/**
 * Une ligne par opération sur les espèces : retrait de chaque fin de marché
 * comptée (avec la date du dépôt qui le couvre), apports, sorties, dépôts
 * (retraits couverts et écart). Ordre chronologique.
 */
export function registreEspeces<S extends SessionEspeces & { notes?: string | null }>(a: {
  sessions: S[]; depots: DepotEspeces[]; couvertures: DepotRetrait[]; mouvements: MouvementCaisse[]
}): LigneRegistre[] {
  const depotsParId = new Map(a.depots.map(d => [d.id, d]))
  const depotDe = new Map(a.couvertures.map(c => [c.session_id, depotsParId.get(c.depot_id)?.date ?? null]))
  const vide = { caisse: null, retire: null, depose: null, couvert: null, ecart: null, deposeLe: null, notes: null }
  const lignes: (LigneRegistre & { tri: string })[] = []
  for (const s of a.sessions) {
    const r = retraitDe(s)
    if (r === null || r <= 0) continue
    lignes.push({ ...vide, tri: `${s.date}|1|${s.created_at}`, date: s.date, operation: 'fin_de_marche', libelle: s.lieu, retire: r,
      deposeLe: depotDe.get(s.id) ?? null, notes: s.notes ?? null })
  }
  for (const m of a.mouvements) {
    lignes.push({ ...vide, tri: `${m.date}|0|${m.created_at}`, date: m.date, operation: m.sens, libelle: m.libelle, caisse: effetMouvement(m) })
  }
  for (const d of lireDepots(a.depots, a.couvertures, a.sessions)) {
    lignes.push({ ...vide, tri: `${d.depot.date}|2|${d.depot.created_at}`, date: d.depot.date, operation: 'depot',
      libelle: d.retraits.map(r => `${r.session.lieu} du ${r.session.date.split('-').reverse().join('/')}`).join(', '),
      depose: d.montant, couvert: d.couvert, ecart: d.ecart, notes: d.depot.notes })
  }
  return lignes.sort((x, y) => x.tri.localeCompare(y.tri)).map(l => {
    const { tri, ...ligne } = l
    void tri
    return ligne
  })
}
