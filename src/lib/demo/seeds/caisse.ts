import { type DemoDb, DEMO_USER_ID, SEASON_2026 } from '../data'
import { centimesEnEuros, eurosEnCentimes, MODES_PAIEMENT, ventilerDepuisTtc } from '../../domain'
import { TAUX_DEMO } from './tva'
import { refusSessionDeposeeDemo } from './especes'

// ============================================================
// Fins de marché en mode démo (migration 017) : données d'exemple et
// équivalents en mémoire de enregistrer_fin_de_marche, supprimer_fin_de_marche,
// de la branche « fin de marché » de sales_set_total et des protections
// (tables en lecture seule, vente non facturable, non supprimable seule).
// ============================================================

type Row = Record<string, any>
type Db = Record<string, any[]>
type Err = { message: string; code?: string }
type Res = { data: any; error: Err | null }

export const TABLES_CAISSE = new Set(['sessions_caisse', 'encaissements', 'caisse_tva'])

const fermesDe = (db: Db, uid: string | null | undefined) =>
  new Set(db.farm_members.filter(m => m.user_id === uid).map(m => m.farm_id as string))

/** Policies 017 : lecture par l'équipe de la ferme. */
export function lignesCaisseDemo(db: Db, t: string, uid: string | null | undefined): Row[] {
  const fermes = fermesDe(db, uid)
  return (db[t] ?? []).filter(r => fermes.has(r.farm_id))
}

/** Branche « fin de marché » de sales_set_total (017) : true si la vente en relève. */
export function totauxVenteCaisseDemo(db: Db, v: Row): boolean {
  const s = (db.sessions_caisse ?? []).find(x => x.sale_id === v.id)
  if (!s) return false
  const ttc = (db.encaissements ?? []).filter(e => e.session_id === s.id).reduce((x, e) => x + eurosEnCentimes(e.montant), 0)
  const parts = (db.caisse_tva ?? []).filter(t => t.session_id === s.id)
    .map(t => ({ ttc: eurosEnCentimes(t.montant_ttc), taux_pb: t.taux_tva_pb as number }))
  const t = v.assujettie_tva ? ventilerDepuisTtc(parts, true) : ventilerDepuisTtc([{ ttc, taux_pb: 0 }], false)
  if (t.total_ttc !== ttc) throw new Error(`Fin de marché : ventilation TVA (${centimesEnEuros(t.total_ttc)} €) différente du total encaissé (${centimesEnEuros(ttc)} €)`)
  v.total = centimesEnEuros(t.total_ht)
  v.total_ht = v.total
  v.total_tva = centimesEnEuros(t.total_tva)
  v.total_ttc = centimesEnEuros(ttc)
  return true
}

/** Écritures directes refusées, vente protégée (triggers et droits de 017). */
export function refusCaisseDemo(db: Db, t: string, op: string, rows: Row[]): Err | null {
  if (TABLES_CAISSE.has(t)) return { code: '42501', message: `permission denied for table ${t}` }
  const estCaisse = (saleId: string) => (db.sessions_caisse ?? []).some(s => s.sale_id === saleId)
  if (t === 'sale_lines' && op === 'insert' && rows.some(l => estCaisse(l.sale_id)))
    return { code: 'P0001', message: 'Vente de fin de marché : elle se modifie depuis l’écran Fin de marché' }
  if (t === 'sales' && op === 'delete' && rows.some(v => estCaisse(v.id)))
    return { code: 'P0001', message: 'Vente de fin de marché : supprimez-la depuis l’écran Fin de marché' }
  return null
}

/** Trigger trg_invoice_sales_caisse : une vente de fin de marché ne se facture pas. */
export function refusFactureCaisseDemo(db: Db, saleIds: string[]): Err | null {
  return saleIds.some(id => (db.sessions_caisse ?? []).some(s => s.sale_id === id))
    ? { code: 'P0001', message: 'Vente de fin de marché : encaissée au comptant, elle ne se facture pas' }
    : null
}

const erreur = (message: string, code = 'P0001'): Res => ({ data: null, error: { code, message } })

/** Centimes exacts, jamais arrondis en silence (comme les contrôles de la fonction SQL). */
function centimes(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const t = String(v).trim()
  return /^-?\d+(?:\.\d{0,2})?$/.test(t) ? eurosEnCentimes(t) : NaN
}

interface CtxRpc { db: Db; me: string; uuid: () => string; maintenant: () => string }

/** enregistrer_fin_de_marche / supprimer_fin_de_marche, mêmes contrôles qu'en base. */
export function rpcCaisseDemo(fn: string, args: Row, ctx: CtxRpc): Res | null {
  const { db, me } = ctx
  if (fn === 'supprimer_fin_de_marche') {
    const s = db.sessions_caisse.find(x => x.id === args.p_id)
    if (!s || !fermesDe(db, me).has(s.farm_id)) return erreur('Fin de marché introuvable ou inaccessible', '42501')
    if ((db.bank_matches ?? []).some(m => m.sale_id === s.sale_id && !m.annule_le))
      return erreur('Vente rapprochée d’un mouvement bancaire : défaire le rapprochement d’abord')
    const deposee = refusSessionDeposeeDemo(db, s, null)  // 018
    if (deposee) return { data: null, error: deposee }
    db.sessions_caisse = db.sessions_caisse.filter(x => x.id !== s.id)
    db.encaissements = db.encaissements.filter(x => x.session_id !== s.id)
    db.caisse_tva = db.caisse_tva.filter(x => x.session_id !== s.id)
    db.sales = db.sales.filter(v => v.id !== s.sale_id)
    return { data: null, error: null }
  }
  if (fn !== 'enregistrer_fin_de_marche') return null

  const p = (args.p ?? {}) as Row
  const farm = p.farm_id as string
  if (!farm || !fermesDe(db, me).has(farm)) return erreur('Ferme introuvable ou inaccessible', '42501')
  const date = String(p.date ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return erreur('Date de la fin de marché requise')
  const lieu = String(p.lieu ?? '').trim()
  if (!lieu) return erreur('Lieu de vente requis (ex. Marché de Merville)')
  const channel = String(p.channel ?? '').trim() || 'Marché'
  const fondDebut = centimes(p.fond_debut) ?? 0
  const comptees = centimes(p.especes_comptees)
  const fondFin = centimes(p.fond_fin)
  if (Number.isNaN(fondDebut) || fondDebut < 0) return erreur(`Fond de caisse au départ invalide : ${p.fond_debut}`)
  if (comptees !== null && (Number.isNaN(comptees) || comptees < 0)) return erreur(`Espèces comptées invalides : ${p.especes_comptees}`)
  if (fondFin !== null) {
    if (comptees === null) return erreur('Fond laissé saisi sans espèces comptées')
    if (Number.isNaN(fondFin) || fondFin < 0) return erreur(`Fond laissé invalide : ${p.fond_fin}`)
    if (fondFin > comptees) return erreur(`Fond laissé (${centimesEnEuros(fondFin)} €) supérieur aux espèces comptées (${centimesEnEuros(comptees)} €)`)
  }
  const enc = (p.encaissements ?? []) as Row[]
  for (const e of enc) {
    if (!(MODES_PAIEMENT as readonly string[]).includes(e.mode)) return erreur(`Moyen de paiement inconnu : ${e.mode}`)
    const c = centimes(e.montant)
    if (c === null || Number.isNaN(c) || c <= 0) return erreur(`Montant invalide pour ${e.mode} : ${e.montant}`)
  }
  const total = enc.reduce((x, e) => x + (centimes(e.montant) as number), 0)
  if (enc.length === 0 || total <= 0) return erreur('Aucun encaissement saisi')
  if (new Set(enc.map(e => e.mode)).size !== enc.length) return erreur('Un seul montant par moyen de paiement')

  const annee = Number(date.slice(0, 4))
  const saison = db.seasons.filter(s => s.farm_id === farm && Number(s.year) === annee)
    .sort((a, b) => Number(!!b.is_active) - Number(!!a.is_active))[0]
    ?? db.seasons.find(s => s.id === p.season_id && s.farm_id === farm)
  if (!saison) return erreur(`Aucune saison ${annee} pour cette ferme : créez-la avant de saisir cette fin de marché`)

  const existante = p.id ? db.sessions_caisse.find(x => x.id === p.id) : null
  if (p.id && (!existante || existante.farm_id !== farm)) return erreur('Fin de marché introuvable ou inaccessible', '42501')
  const anciens = new Map((existante ? db.caisse_tva.filter(t => t.session_id === existante.id) : []).map(t => [t.vat_rate_id, t]))

  // Ventilation : calculée avant toute écriture (tout ou rien, comme la transaction)
  const billing = (db.farm_billing ?? []).find(b => b.farm_id === farm)
  const vente = existante ? db.sales.find(v => v.id === existante.sale_id) : null
  const assujettie = vente ? !!vente.assujettie_tva : !!billing?.assujettie_tva
  const ventilation: Row[] = []
  if (assujettie) {
    const demandes = ((p.tva ?? []) as Row[]).filter(t => centimes(t.montant) !== 0)
    if (demandes.length === 0) {
      const r = db.farm_vat_rates.filter(x => x.farm_id === farm && x.categorie === 'non_travaillee' && x.actif).sort((a, b) => a.ordre - b.ordre)[0]
      if (!r) return erreur('Aucun taux de TVA actif « non travaillée » pour cette ferme : complétez les réglages de facturation')
      demandes.push({ vat_rate_id: r.id, montant: centimesEnEuros(total) })
    }
    for (const d of demandes) {
      const c = centimes(d.montant)
      if (c === null || Number.isNaN(c) || c < 0) return erreur(`Montant TTC par catégorie de TVA invalide : ${d.montant}`)
      const r = db.farm_vat_rates.find(x => x.id === d.vat_rate_id && x.farm_id === farm)
      if (!r) return erreur(`Catégorie de TVA ${d.vat_rate_id} introuvable pour cette ferme`)
      const a = anciens.get(r.id)
      if (!r.actif && !a) return erreur(`Catégorie de TVA « ${r.libelle} » désactivée`)
      ventilation.push({ vat_rate_id: r.id, libelle_tva: a?.libelle_tva ?? r.libelle, taux_tva_pb: a?.taux_tva_pb ?? r.taux_pb, montant_ttc: centimesEnEuros(c) })
    }
    const somme = ventilation.reduce((x, t) => x + eurosEnCentimes(t.montant_ttc), 0)
    if (somme !== total) return erreur(`Ventilation TVA (${centimesEnEuros(somme)} €) différente du total encaissé (${centimesEnEuros(total)} €)`)
  }

  // 018 : fin de marché déposée en banque, retrait et date figés
  if (existante) {
    const deposee = refusSessionDeposeeDemo(db, existante, {
      retrait: comptees === null || fondFin === null ? null : centimesEnEuros(comptees - fondFin), date })
    if (deposee) return { data: null, error: deposee }
  }

  const notes = String(p.notes ?? '').trim() || null
  const maintenant = ctx.maintenant()
  let session: Row
  if (existante) {
    session = existante
    Object.assign(vente!, { season_id: saison.id, date, channel, client: lieu, notes })
  } else {
    const saleId = ctx.uuid()
    db.sales.push({
      id: saleId, season_id: saison.id, user_id: me, date, channel, client: lieu, client_id: null, order_id: null,
      cultures_sold: 'Fin de marché', notes, tiges: 0, prix_unitaire: 0, total: 0, created_at: maintenant,
      assujettie_tva: assujettie, vat_rate_id: null, taux_tva_pb: null,
    })
    session = { id: ctx.uuid(), farm_id: farm, sale_id: saleId, created_by: me, created_at: maintenant }
    db.sessions_caisse.push(session)
  }
  Object.assign(session, {
    season_id: saison.id, date, channel, lieu, notes, updated_at: maintenant,
    fond_debut: centimesEnEuros(fondDebut),
    especes_comptees: comptees === null ? null : centimesEnEuros(comptees),
    fond_fin: fondFin === null ? null : centimesEnEuros(fondFin),
    retrait: comptees === null || fondFin === null ? null : centimesEnEuros(comptees - fondFin),
  })
  db.encaissements = db.encaissements.filter(e => e.session_id !== session.id)
  db.caisse_tva = db.caisse_tva.filter(t => t.session_id !== session.id)
  for (const e of enc) db.encaissements.push({
    id: ctx.uuid(), session_id: session.id, farm_id: farm, mode: e.mode,
    libelle: e.mode === 'autre' ? String(e.libelle ?? '').trim() || null : null, montant: centimesEnEuros(centimes(e.montant) as number),
  })
  for (const t of ventilation) db.caisse_tva.push({ id: ctx.uuid(), session_id: session.id, farm_id: farm, ...t })
  totauxVenteCaisseDemo(db, db.sales.find(v => v.id === session.sale_id)!)
  return { data: session.id, error: null }
}

// ─── Données d'exemple ─────────────────────────────────────────────

const sid = (n: number) => `c7000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const vid = (n: number) => `c7100000-0000-4000-8000-${String(n).padStart(12, '0')}`

// [date, lieu, fond au départ, espèces, Wero, chèque, autre, libellé autre, dont compositions, comptées, fond laissé, notes]
type Exemple = [string, string, number, number, number, number, number, string | null, number, number | null, number | null, string | null]
const EXEMPLES: Exemple[] = [
  ['2026-10-17', 'Marché de Landerneau', 50, 212.5, 96, 18, 0, null, 45, 262.5, 50, null],
  ['2026-10-24', 'Marché de Landerneau', 50, 187, 120.5, 0, 25, 'Bon cadeau', 60, 234, 50, 'Pluie, peu de monde avant 10 h'],
  ['2026-11-07', 'Marché de Plougastel', 40, 143.2, 64, 22, 0, null, 0, 183.2, 40, null],
  ['2026-11-14', 'Marché de Landerneau', 50, 238, 151.3, 35, 0, null, 80, 290, 60, 'Écart : rendu de monnaie à vérifier'],
]

export function seed_caisse(db: DemoDb & Record<string, any[]>): void {
  const x = db as unknown as Db
  x.sessions_caisse ??= []; x.encaissements ??= []; x.caisse_tva ??= []
  const farm = x.farms[0]?.id
  if (!farm) return
  const taux = (id: string) => x.farm_vat_rates.find(t => t.id === id)!
  EXEMPLES.forEach(([date, lieu, fond, esp, wero, cheque, autre, libAutre, compo, comptees, fondFin, notes], i) => {
    const n = i + 1
    const s = { id: sid(n), farm_id: farm, season_id: SEASON_2026, sale_id: vid(n) }
    x.sales.push({
      id: s.sale_id, season_id: SEASON_2026, user_id: DEMO_USER_ID, date, channel: 'Marché', client: lieu, client_id: null, order_id: null,
      cultures_sold: 'Fin de marché', notes, tiges: 0, prix_unitaire: 0, total: 0, created_at: `${date}T17:30:00Z`,
      assujettie_tva: true, vat_rate_id: TAUX_DEMO.nonTravaillee, taux_tva_pb: taux(TAUX_DEMO.nonTravaillee).taux_pb,
    })
    x.sessions_caisse.push({
      ...s, date, channel: 'Marché', lieu, fond_debut: fond, especes_comptees: comptees, fond_fin: fondFin,
      retrait: comptees === null || fondFin === null ? null : centimesEnEuros(eurosEnCentimes(comptees) - eurosEnCentimes(fondFin)),
      notes, created_by: DEMO_USER_ID, created_at: `${date}T17:30:00Z`, updated_at: `${date}T17:30:00Z`,
    })
    const modes: [string, number, string | null][] = [['especes', esp, null], ['wero', wero, null], ['cheque', cheque, null], ['autre', autre, libAutre]]
    modes.filter(([, m]) => m > 0).forEach(([mode, montant, libelle], k) =>
      x.encaissements.push({ id: `c7200000-0000-4000-8000-${String(n * 10 + k).padStart(12, '0')}`, session_id: s.id, farm_id: farm, mode, libelle, montant }))
    const total = eurosEnCentimes(esp) + eurosEnCentimes(wero) + eurosEnCentimes(cheque) + eurosEnCentimes(autre)
    const parts: [string, number][] = [[TAUX_DEMO.nonTravaillee, total - eurosEnCentimes(compo)], [TAUX_DEMO.travaillee, eurosEnCentimes(compo)]]
    parts.filter(([, c]) => c > 0).forEach(([rateId, c], k) => {
      const r = taux(rateId)
      x.caisse_tva.push({ id: `c7300000-0000-4000-8000-${String(n * 10 + k).padStart(12, '0')}`, session_id: s.id, farm_id: farm,
        vat_rate_id: r.id, libelle_tva: r.libelle, taux_tva_pb: r.taux_pb, montant_ttc: centimesEnEuros(c) })
    })
    totauxVenteCaisseDemo(x, x.sales.find(v => v.id === s.sale_id)!)
  })
}
