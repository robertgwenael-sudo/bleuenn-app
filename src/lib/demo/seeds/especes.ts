import { type DemoDb, DEMO_USER_ID } from '../data'
import { centimesEnEuros, eurosEnCentimes } from '../../domain'

// ============================================================
// Espèces en mode démo (migration 018) : dépôts en banque des retraits de fin
// de marché et mouvements de caisse. Équivalents en mémoire de
// enregistrer_depot, supprimer_depot, enregistrer_mouvement_caisse,
// supprimer_mouvement_caisse et des protections (tables en lecture seule,
// fin de marché déposée figée, dépôt rapproché non supprimable).
// ============================================================

type Row = Record<string, any>
type Db = Record<string, any[]>
type Err = { message: string; code?: string }
type Res = { data: any; error: Err | null }

export const TABLES_ESPECES = new Set(['depots_especes', 'depot_retraits', 'mouvements_caisse'])

const fermesDe = (db: Db, uid: string | null | undefined) =>
  new Set(db.farm_members.filter(m => m.user_id === uid).map(m => m.farm_id as string))

/** Policies 018 : lecture par l'équipe de la ferme. */
export function lignesEspecesDemo(db: Db, t: string, uid: string | null | undefined): Row[] {
  const fermes = fermesDe(db, uid)
  return (db[t] ?? []).filter(r => fermes.has(r.farm_id))
}

/** Écritures directes refusées (droits retirés en 018). */
export function refusEspecesDemo(t: string): Err | null {
  return TABLES_ESPECES.has(t) ? { code: '42501', message: `permission denied for table ${t}` } : null
}

const erreur = (message: string, code = 'P0001'): Res => ({ data: null, error: { code, message } })
const inaccessible = (quoi: string): Res => erreur(`${quoi} introuvable ou inaccessible`, '42501')

/** Centimes exacts, jamais arrondis en silence (comme les contrôles de la fonction SQL). */
function centimes(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const t = String(v).trim()
  return /^-?\d+(?:\.\d{0,2})?$/.test(t) ? eurosEnCentimes(t) : NaN
}
const dateValide = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
const dateFr = (d: string) => d.split('-').reverse().join('/')

/**
 * Triggers trg_sessions_caisse_deposee(_maj) de 018, appelés par la démo de
 * enregistrer_fin_de_marche / supprimer_fin_de_marche : une fin de marché
 * déposée ne change ni de retrait ni ne passe après son dépôt, et ne se supprime pas.
 */
export function refusSessionDeposeeDemo(db: Db, session: Row, nouvelle: { retrait: string | number | null; date: string } | null): Err | null {
  const c = (db.depot_retraits ?? []).find(x => x.session_id === session.id)
  if (!c) return null
  const d = (db.depots_especes ?? []).find(x => x.id === c.depot_id)
  const quand = d ? dateFr(d.date) : '?'
  if (!nouvelle) return { code: 'P0001', message: `Fin de marché du ${dateFr(session.date)} déposée en banque (dépôt du ${quand}) : retirez-la du dépôt avant de la supprimer` }
  const avant = session.retrait === null ? null : eurosEnCentimes(session.retrait)
  const apres = nouvelle.retrait === null ? null : eurosEnCentimes(nouvelle.retrait)
  if (avant !== apres) return { code: 'P0001', message: `Fin de marché du ${dateFr(session.date)} déposée en banque (dépôt du ${quand}) : retirez-la du dépôt avant de changer les espèces comptées ou le fond laissé` }
  if (d && nouvelle.date > d.date) return { code: 'P0001', message: `Fin de marché déposée le ${quand} : elle ne peut pas être datée après son dépôt` }
  return null
}

interface CtxRpc { db: Db; me: string; uuid: () => string; maintenant: () => string }

const lienActifDepot = (db: Db, id: string) => (db.bank_matches ?? []).filter(m => m.depot_id === id && !m.annule_le)

/** Les quatre fonctions de 018, mêmes contrôles qu'en base. null : fonction inconnue ici. */
export function rpcEspecesDemo(fn: string, args: Row, ctx: CtxRpc): Res | null {
  const { db, me } = ctx
  for (const t of TABLES_ESPECES) db[t] ??= []
  const fermes = fermesDe(db, me)

  if (fn === 'supprimer_depot') {
    const d = db.depots_especes.find(x => x.id === args.p_id)
    if (!d || !fermes.has(d.farm_id)) return inaccessible('Dépôt')
    if (lienActifDepot(db, d.id).length) return erreur('Dépôt rapproché d’un mouvement bancaire : défaire le rapprochement d’abord')
    db.depot_retraits = db.depot_retraits.filter(x => x.depot_id !== d.id)
    db.depots_especes = db.depots_especes.filter(x => x.id !== d.id)
    for (const m of db.bank_matches ?? []) if (m.depot_id === d.id) m.depot_id = null
    return { data: null, error: null }
  }
  if (fn === 'supprimer_mouvement_caisse') {
    const m = db.mouvements_caisse.find(x => x.id === args.p_id)
    if (!m || !fermes.has(m.farm_id)) return inaccessible('Mouvement de caisse')
    db.mouvements_caisse = db.mouvements_caisse.filter(x => x.id !== m.id)
    return { data: null, error: null }
  }
  if (fn === 'enregistrer_mouvement_caisse') {
    const p = (args.p ?? {}) as Row
    if (!p.farm_id || !fermes.has(p.farm_id)) return inaccessible('Ferme')
    if (!dateValide(p.date)) return erreur('Date du mouvement requise')
    if (p.sens !== 'apport' && p.sens !== 'sortie') return erreur(`Sens du mouvement inconnu : ${p.sens ?? 'vide'}`)
    const c = centimes(p.montant)
    if (c === null || Number.isNaN(c) || c <= 0) return erreur(`Montant invalide : ${p.montant ?? 'vide'}`)
    const libelle = String(p.libelle ?? '').trim()
    if (!libelle) return erreur('Libellé requis (ex. monnaie retirée à la banque)')
    if (libelle.length > 120) return erreur('Libellé : 120 caractères au plus')
    const maintenant = ctx.maintenant()
    if (p.id) {
      const m = db.mouvements_caisse.find(x => x.id === p.id)
      if (!m || m.farm_id !== p.farm_id) return inaccessible('Mouvement de caisse')
      Object.assign(m, { date: p.date, sens: p.sens, montant: centimesEnEuros(c), libelle, updated_at: maintenant })
      return { data: m.id, error: null }
    }
    const id = ctx.uuid()
    db.mouvements_caisse.push({ id, farm_id: p.farm_id, date: p.date, sens: p.sens, montant: centimesEnEuros(c), libelle,
      created_by: me, created_at: maintenant, updated_at: maintenant })
    return { data: id, error: null }
  }
  if (fn !== 'enregistrer_depot') return null

  const p = (args.p ?? {}) as Row
  const farm = p.farm_id as string
  if (!farm || !fermes.has(farm)) return inaccessible('Ferme')
  if (!dateValide(p.date)) return erreur('Date du dépôt requise')
  const c = centimes(p.montant)
  if (c === null || Number.isNaN(c) || c <= 0) return erreur(`Montant déposé invalide : ${p.montant ?? 'vide'}`)
  const notes = String(p.notes ?? '').trim() || null
  if (notes && notes.length > 500) return erreur('Notes : 500 caractères au plus')
  const ids = [...new Set((p.sessions ?? []) as string[])]
  if (ids.length === 0) return erreur('Choisissez au moins un retrait à déposer')
  const existant = p.id ? db.depots_especes.find(x => x.id === p.id) : null
  if (p.id) {
    if (!existant || existant.farm_id !== farm) return inaccessible('Dépôt')
    const rapproche = lienActifDepot(db, existant.id).reduce((s, m) => s + eurosEnCentimes(m.amount), 0)
    if (c < rapproche) return erreur(`Dépôt rapproché du relevé pour ${centimesEnEuros(rapproche)} € : défaites le rapprochement avant de baisser son montant`)
  }
  const sessions = ids.map(id => db.sessions_caisse.find(s => s.id === id && s.farm_id === farm))
  if (sessions.some(s => !s)) return inaccessible('Fin de marché')
  for (const s of sessions as Row[]) {
    const quoi = `Fin de marché du ${dateFr(s.date)}`
    if (s.retrait === null || eurosEnCentimes(s.retrait) <= 0) return erreur(`${quoi} : aucun retrait à déposer (espèces non comptées ou tout laissé en caisse)`)
    if (s.date > p.date) return erreur(`${quoi} : postérieure au dépôt du ${dateFr(p.date)}`)
    const autre = db.depot_retraits.find(x => x.session_id === s.id && x.depot_id !== existant?.id)
    if (autre) return erreur(`Le retrait du ${dateFr(s.date)} est déjà couvert par un autre dépôt`)
  }
  const maintenant = ctx.maintenant()
  let depot: Row
  if (existant) {
    depot = Object.assign(existant, { date: p.date, montant: centimesEnEuros(c), notes, updated_at: maintenant })
  } else {
    depot = { id: ctx.uuid(), farm_id: farm, date: p.date, montant: centimesEnEuros(c), notes, created_by: me, created_at: maintenant, updated_at: maintenant }
    db.depots_especes.push(depot)
  }
  db.depot_retraits = db.depot_retraits.filter(x => x.depot_id !== depot.id)
  for (const id of ids) db.depot_retraits.push({ depot_id: depot.id, session_id: id, farm_id: farm })
  return { data: depot.id, error: null }
}

// ─── Données d'exemple ─────────────────────────────────────────────

export const ID_DEPOT_DEMO = 'c7400000-0000-4000-8000-000000000001'

/**
 * Après seed_caisse : un dépôt couvrant les deux premiers marchés de Landerneau
 * (rapproché par seed_gestion), les deux suivants restent à déposer ; un apport
 * de 10 € de monnaie entre Plougastel (40 € laissés) et Landerneau (50 € au départ).
 */
export function seed_especes(db: DemoDb & Record<string, any[]>): void {
  const x = db as unknown as Db
  for (const t of TABLES_ESPECES) x[t] ??= []
  const farm = x.farms[0]?.id
  if (!farm) return
  const couvertes = x.sessions_caisse.filter(s => s.retrait !== null && eurosEnCentimes(s.retrait) > 0)
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 2)
  if (couvertes.length) {
    const total = couvertes.reduce((s, r) => s + eurosEnCentimes(r.retrait), 0)
    x.depots_especes.push({ id: ID_DEPOT_DEMO, farm_id: farm, date: '2026-10-26', montant: centimesEnEuros(total),
      notes: 'Bordereau 0042, agence de Landerneau', created_by: DEMO_USER_ID, created_at: '2026-10-26T10:00:00Z', updated_at: '2026-10-26T10:00:00Z' })
    for (const s of couvertes) x.depot_retraits.push({ depot_id: ID_DEPOT_DEMO, session_id: s.id, farm_id: farm })
  }
  x.mouvements_caisse.push({ id: 'c7500000-0000-4000-8000-000000000001', farm_id: farm, date: '2026-11-10', sens: 'apport', montant: 10,
    libelle: 'Monnaie retirée à la banque', created_by: DEMO_USER_ID, created_at: '2026-11-10T11:00:00Z', updated_at: '2026-11-10T11:00:00Z' })
}
