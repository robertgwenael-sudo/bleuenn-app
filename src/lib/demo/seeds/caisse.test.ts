// Fins de marché en démo (017) : données cohérentes, mêmes refus qu'en base.
import { describe, expect, it } from 'vitest'
import { buildDemoDb, DEMO_USER_ID, DEMO_TEAMMATE_ID } from '../data'
import { extendDemoDb } from './index'
import { eurosEnCentimes, lireSession, type SessionComplete } from '../../domain'
import { refusCaisseDemo, refusFactureCaisseDemo, rpcCaisseDemo } from './caisse'
import { TAUX_DEMO } from './tva'

const nouvelle = () => extendDemoDb(buildDemoDb()) as any
let n = 0
const ctx = (db: any, me = DEMO_USER_ID) => ({ db, me, uuid: () => `d0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, maintenant: () => '2026-11-22T17:00:00Z' })
const complete = (db: any, id: string): SessionComplete => {
  const s = db.sessions_caisse.find((x: any) => x.id === id)
  return { ...s, encaissements: db.encaissements.filter((e: any) => e.session_id === id), tva: db.caisse_tva.filter((t: any) => t.session_id === id) }
}

describe('démo fins de marché', () => {
  it('quatre exemples, vente correspondante au TTC exact, un écart de caisse', () => {
    const db = nouvelle()
    expect(db.sessions_caisse).toHaveLength(4)
    const ecarts = []
    for (const s of db.sessions_caisse) {
      const l = lireSession(complete(db, s.id))
      const v = db.sales.find((x: any) => x.id === s.sale_id)
      expect(v.client).toBe(s.lieu)
      expect(eurosEnCentimes(v.total_ttc)).toBe(l.total_ttc)
      expect(eurosEnCentimes(v.total)).toBe(l.totaux.total_ht)
      expect(eurosEnCentimes(v.total_tva)).toBe(l.totaux.total_tva)
      ecarts.push(l.bilan.ecart)
    }
    expect(ecarts.some(e => e !== 0)).toBe(true)
  })

  it('enregistrer, modifier, supprimer', () => {
    const db = nouvelle()
    const farm = db.farms[0].id
    const p = {
      farm_id: farm, date: '2026-11-21', lieu: 'Marché de Merville', fond_debut: 50, especes_comptees: 228.5, fond_fin: 50,
      encaissements: [{ mode: 'especes', montant: 180 }, { mode: 'wero', montant: 250.04 }],
      tva: [{ vat_rate_id: TAUX_DEMO.nonTravaillee, montant: 360.04 }, { vat_rate_id: TAUX_DEMO.travaillee, montant: 70 }],
    }
    const r = rpcCaisseDemo('enregistrer_fin_de_marche', { p }, ctx(db))!
    expect(r.error).toBeNull()
    const s = db.sessions_caisse.find((x: any) => x.id === r.data)
    const v = db.sales.find((x: any) => x.id === s.sale_id)
    expect([v.total_ttc, v.total_tva, v.total]).toEqual([430.04, 44.4, 385.64])
    expect(s.retrait).toBe(178.5)
    // Membre : modifie
    const r2 = rpcCaisseDemo('enregistrer_fin_de_marche', { p: { ...p, id: r.data, encaissements: [{ mode: 'cheque', montant: 12 }], tva: [], especes_comptees: null, fond_fin: null } }, ctx(db, DEMO_TEAMMATE_ID))!
    expect(r2.error).toBeNull()
    expect([v.total_ttc, v.total_tva]).toEqual([12, 1.09])
    expect(db.encaissements.filter((e: any) => e.session_id === r.data)).toHaveLength(1)
    // Refus
    for (const [maj, motif] of [
      [{ encaissements: [] }, /Aucun encaissement/],
      [{ encaissements: [{ mode: 'cb', montant: 1 }] }, /inconnu/],
      [{ encaissements: [{ mode: 'wero', montant: 5.001 }] }, /invalide/],
      [{ especes_comptees: 10, fond_fin: 20 }, /supérieur/],
      [{ tva: [{ vat_rate_id: TAUX_DEMO.nonTravaillee, montant: 1 }] }, /différente du total/],
      [{ date: '2031-01-01' }, /Aucune saison 2031/],
    ] as const) {
      expect(rpcCaisseDemo('enregistrer_fin_de_marche', { p: { ...p, ...maj } }, ctx(db))!.error?.message).toMatch(motif)
    }
    expect(rpcCaisseDemo('enregistrer_fin_de_marche', { p }, ctx(db, 'inconnu'))!.error?.code).toBe('42501')
    // Protections
    expect(refusCaisseDemo(db, 'encaissements', 'insert', [{}])?.code).toBe('42501')
    expect(refusCaisseDemo(db, 'sales', 'delete', [v])?.message).toMatch(/Fin de marché/)
    expect(refusCaisseDemo(db, 'sale_lines', 'insert', [{ sale_id: v.id }])).not.toBeNull()
    expect(refusFactureCaisseDemo(db, [v.id])?.message).toMatch(/ne se facture pas/)
    // Suppression : tout part
    expect(rpcCaisseDemo('supprimer_fin_de_marche', { p_id: r.data }, ctx(db))!.error).toBeNull()
    expect(db.sales.some((x: any) => x.id === v.id)).toBe(false)
    expect(db.encaissements.some((e: any) => e.session_id === r.data)).toBe(false)
  })
})
