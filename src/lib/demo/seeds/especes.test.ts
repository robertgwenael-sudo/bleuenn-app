// Espèces en démo (018) : données cohérentes, mêmes refus qu'en base.
import { describe, expect, it } from 'vitest'
import { buildDemoDb, DEMO_USER_ID, DEMO_TEAMMATE_ID } from '../data'
import { extendDemoDb } from './index'
import { eurosEnCentimes, ouSontLesEspeces, fondPropose } from '../../domain'
import { ID_DEPOT_DEMO, refusEspecesDemo, rpcEspecesDemo } from './especes'
import { rpcCaisseDemo } from './caisse'
import { gestionAvantEcriture } from './gestion'

const nouvelle = () => extendDemoDb(buildDemoDb()) as any
let n = 0
const ctx = (db: any, me = DEMO_USER_ID) => ({ db, me, uuid: () => `d1000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, maintenant: () => '2026-12-20T17:00:00Z' })
const rpc = (db: any, fn: string, args: any, me = DEMO_USER_ID) => rpcEspecesDemo(fn, args, ctx(db, me))!

describe('démo espèces', () => {
  it('un dépôt rapproché couvrant deux marchés, deux retraits à déposer, un apport entre deux marchés', () => {
    const db = nouvelle()
    expect(db.depots_especes).toHaveLength(1)
    expect(db.depot_retraits).toHaveLength(2)
    const ou = ouSontLesEspeces({ sessions: db.sessions_caisse, depots: db.depots_especes, couvertures: db.depot_retraits, mouvements: db.mouvements_caisse, date: '2026-12-20' })
    expect(ou.depose.montant).toBe(39650)
    expect(ou.aDeposer.retraits).toHaveLength(2)
    expect(ou.aDeposer.montant).toBe(14320 + 23000)
    expect(ou.ecartDepots).toBe(0)
    // Fond du 14/11 : 40 laissés à Plougastel le 07/11 + 10 apportés le 10/11, comme saisi
    const s14 = db.sessions_caisse.find((s: any) => s.date === '2026-11-14')
    const f = fondPropose(db.sessions_caisse, db.mouvements_caisse, s14.lieu, s14.date, s14.id)!
    expect(f.montant).toBe(eurosEnCentimes(s14.fond_debut))
    expect(f.mouvements).toHaveLength(1)
    // Après le dernier marché, plus de mouvement : 60 € laissés
    expect(fondPropose(db.sessions_caisse, db.mouvements_caisse, 'Marché de Landerneau', '2026-11-22', null)!.montant).toBe(6000)
    // Versement d'espèces du relevé rapproché du dépôt, aucune vente de fin de marché rapprochée
    const lien = db.bank_matches.find((m: any) => m.kind === 'depot')
    expect(lien.depot_id).toBe(ID_DEPOT_DEMO)
    expect(eurosEnCentimes(lien.amount)).toBe(39650)
    const ventesCaisse = new Set(db.sessions_caisse.map((s: any) => s.sale_id))
    expect(db.bank_matches.some((m: any) => ventesCaisse.has(m.sale_id))).toBe(false)
  })

  it('dépôt : enregistrer, modifier, refus, supprimer', () => {
    const db = nouvelle()
    const farm = db.farms[0].id
    const libres = db.sessions_caisse.filter((s: any) => !db.depot_retraits.some((c: any) => c.session_id === s.id))
    const p = { farm_id: farm, date: '2026-11-30', montant: 373, notes: ' Bordereau 43 ', sessions: libres.map((s: any) => s.id) }
    const r = rpc(db, 'enregistrer_depot', { p })
    expect(r.error).toBeNull()
    expect(db.depots_especes.find((d: any) => d.id === r.data).notes).toBe('Bordereau 43')
    // Un retrait n'est couvert que par un seul dépôt
    expect(rpc(db, 'enregistrer_depot', { p: { ...p, sessions: [libres[0].id] } }).error?.message).toMatch(/déjà couvert/)
    // Modification par une coéquipière (membre de la ferme)
    expect(rpc(db, 'enregistrer_depot', { p: { ...p, id: r.data, sessions: [libres[1].id], montant: 230 } }, DEMO_TEAMMATE_ID).error).toBeNull()
    expect(db.depot_retraits.filter((c: any) => c.depot_id === r.data)).toHaveLength(1)
    for (const [maj, motif] of [
      [{ montant: 0 }, /Montant/], [{ montant: '1.234' }, /Montant/], [{ sessions: [] }, /au moins un retrait/],
      [{ date: '2026-11-01' }, /postérieure/], [{ date: '' }, /Date/],
    ] as const) expect(rpc(db, 'enregistrer_depot', { p: { ...p, ...maj } }).error?.message).toMatch(motif)
    expect(rpc(db, 'enregistrer_depot', { p }, 'inconnu').error?.code).toBe('42501')
    expect(rpc(db, 'supprimer_depot', { p_id: r.data }, 'inconnu').error?.code).toBe('42501')
    expect(refusEspecesDemo('depots_especes')?.code).toBe('42501')
    expect(rpc(db, 'supprimer_depot', { p_id: r.data }).error).toBeNull()
    expect(db.depot_retraits.some((c: any) => c.depot_id === r.data)).toBe(false)
  })

  it('dépôt rapproché : non supprimable, montant borné ; fin de marché déposée figée', () => {
    const db = nouvelle()
    expect(rpc(db, 'supprimer_depot', { p_id: ID_DEPOT_DEMO }).error?.message).toMatch(/rapproché/)
    const d = db.depots_especes[0]
    const sessions = db.depot_retraits.map((c: any) => c.session_id)
    expect(rpc(db, 'enregistrer_depot', { p: { id: d.id, farm_id: d.farm_id, date: d.date, montant: 100, sessions } }).error?.message).toMatch(/baisser son montant/)
    // Fin de marché couverte : suppression et changement de retrait refusés
    const s = db.sessions_caisse.find((x: any) => x.id === sessions[0])
    const c = { db, me: DEMO_USER_ID, uuid: () => 'x', maintenant: () => '2026-12-20T17:00:00Z' }
    expect(rpcCaisseDemo('supprimer_fin_de_marche', { p_id: s.id }, c)!.error?.message).toMatch(/déposée en banque/)
    const enc = db.encaissements.filter((e: any) => e.session_id === s.id).map((e: any) => ({ mode: e.mode, montant: e.montant, libelle: e.libelle }))
    const tva = db.caisse_tva.filter((t: any) => t.session_id === s.id).map((t: any) => ({ vat_rate_id: t.vat_rate_id, montant: t.montant_ttc }))
    const base = { id: s.id, farm_id: s.farm_id, date: s.date, lieu: s.lieu, fond_debut: s.fond_debut, especes_comptees: s.especes_comptees, fond_fin: s.fond_fin, encaissements: enc, tva }
    expect(rpcCaisseDemo('enregistrer_fin_de_marche', { p: { ...base, notes: 'ok' } }, c)!.error).toBeNull()
    expect(rpcCaisseDemo('enregistrer_fin_de_marche', { p: { ...base, fond_fin: 10 } }, c)!.error?.message).toMatch(/déposée en banque/)
    expect(rpcCaisseDemo('enregistrer_fin_de_marche', { p: { ...base, date: '2026-12-01' } }, c)!.error?.message).toMatch(/datée après son dépôt/)
  })

  it('rapprochement : vente de fin de marché hors espèces seulement, dépôt sur un crédit', () => {
    const db = nouvelle()
    const s = db.sessions_caisse.find((x: any) => !db.depot_retraits.some((c: any) => c.session_id === x.id))
    const v = db.sales.find((x: any) => x.id === s.sale_id)
    const especes = db.encaissements.filter((e: any) => e.session_id === s.id && e.mode === 'especes').reduce((t: number, e: any) => t + eurosEnCentimes(e.montant), 0)
    const reste = eurosEnCentimes(v.total_ttc) - especes
    const tx = { id: 'tx-demo', farm_id: s.farm_id, account_id: db.bank_accounts[0].id, date: '2026-12-01', label: 'WERO', amount: 1000, empreinte: '' }
    db.bank_transactions.push(tx)
    const lien = (o: any) => gestionAvantEcriture(db, 'bank_matches', { transaction_id: tx.id, amount: 0, cost_id: null, payment_id: null, sale_id: null, depot_id: null, categorie: null, ...o }, null, DEMO_USER_ID)
    expect(lien({ kind: 'vente', sale_id: v.id, amount: (reste + 1) / 100 })?.message).toMatch(/reste à rapprocher/)
    expect(lien({ kind: 'vente', sale_id: v.id, amount: reste / 100 })).toBeNull()
    const nouveau = rpc(db, 'enregistrer_depot', { p: { farm_id: s.farm_id, date: '2026-12-01', montant: 10, sessions: [s.id] } }).data
    expect(lien({ kind: 'depot', depot_id: nouveau, amount: 10 })).toBeNull()
    expect(lien({ kind: 'depot', depot_id: nouveau, amount: 10, sale_id: v.id })?.code).toBe('23514')
  })

  it('mouvements de caisse', () => {
    const db = nouvelle()
    const farm = db.farms[0].id
    const p = { farm_id: farm, date: '2026-12-01', sens: 'sortie', montant: '12.40', libelle: ' Ficelle ' }
    const r = rpc(db, 'enregistrer_mouvement_caisse', { p })
    expect(r.error).toBeNull()
    expect(db.mouvements_caisse.find((m: any) => m.id === r.data)).toMatchObject({ libelle: 'Ficelle', montant: 12.4 })
    for (const [maj, motif] of [[{ sens: 'x' }, /Sens/], [{ montant: -1 }, /Montant/], [{ libelle: '' }, /Libellé/], [{ libelle: 'x'.repeat(121) }, /120 caractères/]] as const)
      expect(rpc(db, 'enregistrer_mouvement_caisse', { p: { ...p, ...maj } }).error?.message).toMatch(motif)
    expect(rpc(db, 'enregistrer_mouvement_caisse', { p: { ...p, id: r.data, montant: 5 } }).error).toBeNull()
    expect(rpc(db, 'supprimer_mouvement_caisse', { p_id: r.data }, 'inconnu').error?.code).toBe('42501')
    expect(rpc(db, 'supprimer_mouvement_caisse', { p_id: r.data }).error).toBeNull()
  })
})
