import { describe, expect, it } from 'vitest'
import {
  analyserSaisie, bilanCaisse, cleLieu, encaissementsParMode, fondReporte, formatSaisie, lieuxConnus, lireMontantSaisi,
  lireSession, payloadFinDeMarche, saisieDepuisSession, sensEcart, totauxParMois, tvaDepuisTtc, ventilerDepuisTtc,
  type SaisieFinDeMarche, type SessionComplete, type TauxCaisse,
} from './caisse'
import { ventilerTva } from './tva'

// Taux de test : paramètres (jamais lus du code de l'appli), en points de base.
const DIX = 1000
const VINGT = 2000
const TAUX: TauxCaisse = {
  defaut: { id: 'nt', taux_pb: DIX, libelle: 'Fleur non travaillée' },
  compositions: { id: 'tr', taux_pb: VINGT, libelle: 'Fleur travaillée' },
}

const saisie = (p: Partial<SaisieFinDeMarche> = {}): SaisieFinDeMarche => ({
  date: '2026-12-19', channel: 'Marché', lieu: 'Marché de Merville', especes: '', wero: '', cheque: '', autre: '',
  libelleAutre: '', compositions: '', fond_debut: '', especes_comptees: '', fond_fin: '', notes: '', ...p,
})

const session = (p: Partial<SessionComplete> = {}): SessionComplete => ({
  id: 's', farm_id: 'f', season_id: 'se', sale_id: 'v', date: '2026-12-19', channel: 'Marché', lieu: 'Marché de Merville',
  fond_debut: '50.00', especes_comptees: '228.50', fond_fin: '50.00', retrait: '178.50', notes: null, created_by: null,
  created_at: '2026-12-19T17:00:00Z', updated_at: '2026-12-19T17:00:00Z',
  encaissements: [
    { id: 'e1', session_id: 's', farm_id: 'f', mode: 'especes', libelle: null, montant: '180.00' },
    { id: 'e2', session_id: 's', farm_id: 'f', mode: 'wero', libelle: null, montant: '150.04' },
    { id: 'e3', session_id: 's', farm_id: 'f', mode: 'cheque', libelle: null, montant: '60.00' },
    { id: 'e4', session_id: 's', farm_id: 'f', mode: 'autre', libelle: 'Bon cadeau', montant: '40.00' },
  ],
  tva: [
    { id: 't1', session_id: 's', farm_id: 'f', vat_rate_id: 'nt', libelle_tva: 'Fleur non travaillée', taux_tva_pb: DIX, montant_ttc: '360.04' },
    { id: 't2', session_id: 's', farm_id: 'f', vat_rate_id: 'tr', libelle_tva: 'Fleur travaillée', taux_tva_pb: VINGT, montant_ttc: '70.00' },
  ],
  ...p,
})

describe('TVA depuis le TTC', () => {
  it('TVA = round(TTC × taux / (1 + taux)), au centime', () => {
    expect(tvaDepuisTtc(43004, DIX)).toBe(3909)   // 430,04 € TTC à 10 % → 39,09 €
    expect(tvaDepuisTtc(36004, DIX)).toBe(3273)
    expect(tvaDepuisTtc(7000, VINGT)).toBe(1167)
    expect(tvaDepuisTtc(1100, DIX)).toBe(100)
    expect(tvaDepuisTtc(0, VINGT)).toBe(0)
    expect(tvaDepuisTtc(5, DIX)).toBe(0)            // 0,45 centime → 0
    expect(tvaDepuisTtc(6, DIX)).toBe(1)            // 0,545… → 1 (moitié loin de zéro)
  })

  it('le TTC saisi reste le TTC : HT = TTC − TVA, là où le calcul depuis le HT dériverait', () => {
    const t = ventilerDepuisTtc([{ ttc: 43004, taux_pb: DIX }], true)
    expect(t).toMatchObject({ total_ttc: 43004, total_tva: 3909, total_ht: 39095 })
    // Le modèle « prix HT » (014) redonne 430,05 € : d'où la branche « fin de marché » de 017
    expect(ventilerTva([{ montant_ht: 39095, taux_pb: DIX }], true).total_ttc).toBe(43005)
  })

  it('ventile par taux, TVA calculée sur le TTC de chaque taux', () => {
    const t = ventilerDepuisTtc([
      { ttc: 30000, taux_pb: DIX, libelle: 'Fleur non travaillée' },
      { ttc: 6004, taux_pb: DIX, libelle: 'Fleur non travaillée' },
      { ttc: 7000, taux_pb: VINGT, libelle: 'Fleur travaillée' },
      { ttc: 0, taux_pb: 550 },
    ], true)
    expect(t.total_ttc).toBe(43004)
    expect(t.total_tva).toBe(3273 + 1167)
    expect(t.total_ht).toBe(43004 - 4440)
    expect(t.ventilation).toEqual([
      { taux_pb: DIX, libelle: 'Fleur non travaillée', base_ht: 32731, tva: 3273, ttc: 36004 },
      { taux_pb: VINGT, libelle: 'Fleur travaillée', base_ht: 5833, tva: 1167, ttc: 7000 },
    ])
  })

  it('ferme non assujettie : TVA nulle, HT = TTC', () => {
    expect(ventilerDepuisTtc([{ ttc: 3333, taux_pb: VINGT }], false)).toEqual({ total_ttc: 3333, total_tva: 0, total_ht: 3333, ventilation: [] })
  })

  it('refuse un montant non entier ou négatif', () => {
    expect(() => tvaDepuisTtc(10.5, DIX)).toThrow()
    expect(() => ventilerDepuisTtc([{ ttc: -1, taux_pb: DIX }], true)).toThrow()
    expect(() => tvaDepuisTtc(100, 10001)).toThrow()
  })
})

describe('fond de caisse', () => {
  it('espèces attendues, écart et retrait', () => {
    expect(bilanCaisse({ fond_debut: 5000, ventes_especes: 18000, especes_comptees: 22850, fond_fin: 5000 }))
      .toEqual({ attendues: 23000, ecart: -150, retrait: 17850 })
    expect(bilanCaisse({ fond_debut: 5000, ventes_especes: 18000, especes_comptees: 23020, fond_fin: null }))
      .toEqual({ attendues: 23000, ecart: 20, retrait: null })
    expect(bilanCaisse({ fond_debut: 0, ventes_especes: 0, especes_comptees: null, fond_fin: null }))
      .toEqual({ attendues: 0, ecart: null, retrait: null })
  })

  it('sens de l’écart', () => {
    expect(sensEcart(0)).toBe('juste')
    expect(sensEcart(-150)).toBe('manque')
    expect(sensEcart(20)).toBe('excedent')
  })

  it('fond reporté : une seule caisse, dernière session de la ferme quel que soit le lieu', () => {
    const sessions = [
      { id: 'a', date: '2026-12-05', lieu: 'Marché de Merville', fond_fin: '40.00', created_at: '2026-12-05T17:00:00Z' },
      { id: 'b', date: '2026-12-12', lieu: 'marché de merville ', fond_fin: '50.00', created_at: '2026-12-12T17:00:00Z' },
      { id: 'c', date: '2026-12-14', lieu: 'Marché de Locquirec', fond_fin: '30.00', created_at: '2026-12-14T17:00:00Z' },
      { id: 'd', date: '2026-12-16', lieu: 'Marché de Merville', fond_fin: null, created_at: '2026-12-16T17:00:00Z' },
      { id: 'e', date: '2026-12-26', lieu: 'Marché de Merville', fond_fin: '70.00', created_at: '2026-12-26T17:00:00Z' },
    ]
    expect(fondReporte(sessions, 'Marché de Merville', '2026-12-19')).toEqual({ montant: 3000, date: '2026-12-14', lieu: 'Marché de Locquirec', autreLieu: true })
    expect(fondReporte(sessions, 'Marché de Locquirec', '2026-12-19')).toEqual({ montant: 3000, date: '2026-12-14', lieu: 'Marché de Locquirec', autreLieu: false })
    expect(fondReporte(sessions, 'Marché de Plouha', '2026-12-19')).toEqual({ montant: 3000, date: '2026-12-14', lieu: 'Marché de Locquirec', autreLieu: true })
    // En modification : la session elle-même est exclue
    expect(fondReporte(sessions, 'Marché de Merville', '2026-12-12', 'b')?.montant).toBe(4000)
    expect(fondReporte(sessions, 'Marché de Plouha', '2026-12-27')?.montant).toBe(7000)
    expect(fondReporte(sessions, 'Marché de Merville', '2026-12-01')).toBeNull()
    expect(fondReporte([], '', '2026-12-01')).toBeNull()
  })

  it('lieux comparés sans casse, accents ni espaces superflus ; lieux connus du plus récent', () => {
    expect(cleLieu('  Marché   de MERVILLE ')).toBe('marche de merville')
    expect(lieuxConnus([
      { lieu: 'Marché de Merville', date: '2026-12-05' },
      { lieu: 'marche de merville', date: '2026-12-12' },
      { lieu: 'Biocoop Quimper', date: '2026-12-10' },
      { lieu: null, date: '2026-12-20' },
      { lieu: ' ', date: '2026-12-20' },
    ])).toEqual(['marche de merville', 'Biocoop Quimper'])
  })
})

describe('lecture des sessions et totaux', () => {
  it('totaux par moyen de paiement', () => {
    expect(encaissementsParMode(session().encaissements)).toEqual({ especes: 18000, wero: 15004, cheque: 6000, autre: 4000 })
    expect(() => encaissementsParMode([{ mode: 'cb' as never, montant: 1 }])).toThrow(/inconnu/)
  })

  it('une session lue : TTC, HT, TVA, écart, retrait', () => {
    const l = lireSession(session())
    expect(l.total_ttc).toBe(43004)
    expect(l.totaux).toMatchObject({ total_tva: 4440, total_ht: 38564 })
    expect(l.bilan).toEqual({ attendues: 23000, ecart: -150, retrait: 17850 })
    expect(l.libelleAutre).toBe('Bon cadeau')
  })

  it('session sans ventilation (ferme non assujettie ce jour-là) : HT = TTC', () => {
    expect(lireSession(session({ tva: [] })).totaux).toEqual({ total_ttc: 43004, total_tva: 0, total_ht: 43004, ventilation: [] })
  })

  it('ventilation incohérente : erreur, jamais un total faux', () => {
    expect(() => lireSession(session({ tva: [session().tva[0]] }))).toThrow(/ventilation/)
  })

  it('totaux du mois par moyen de paiement', () => {
    const t = totauxParMois([
      session(),
      session({ id: 's2', date: '2026-12-05', especes_comptees: null, fond_fin: null, encaissements: [
        { id: 'x', session_id: 's2', farm_id: 'f', mode: 'especes', libelle: null, montant: '20.00' },
      ], tva: [{ id: 'y', session_id: 's2', farm_id: 'f', vat_rate_id: 'nt', libelle_tva: 'Fleur non travaillée', taux_tva_pb: DIX, montant_ttc: '20.00' }] }),
      session({ id: 's3', date: '2026-11-28' }),
    ])
    expect(t.map(m => m.mois)).toEqual(['2026-12', '2026-11'])
    expect(t[0]).toMatchObject({
      nb: 2, parMode: { especes: 20000, wero: 15004, cheque: 6000, autre: 4000 }, total_ttc: 45004,
      total_tva: 4440 + 182, total_ht: 45004 - 4622, ecart: -150, retrait: 17850,
    })
  })
})

describe('saisie d’une fin de marché', () => {
  it('lecture des montants saisis', () => {
    expect(lireMontantSaisi('12,5')).toBe(1250)
    expect(lireMontantSaisi(' 1 234,50 € ')).toBe(123450)
    expect(lireMontantSaisi('')).toBeNull()
    expect(lireMontantSaisi('12,345')).toBe('invalide')
    expect(lireMontantSaisi('-3')).toBe('invalide')
    expect(lireMontantSaisi('abc')).toBe('invalide')
  })

  it('calcul en direct : total, TVA, écart', () => {
    const a = analyserSaisie(saisie({ especes: '180', wero: '150,04', cheque: '60', autre: '40', libelleAutre: 'Bon cadeau',
      compositions: '70', fond_debut: '50', especes_comptees: '228,50', fond_fin: '50' }), TAUX, true)
    expect(a.valide).toBe(true)
    expect(a.total_ttc).toBe(43004)
    expect(a.totaux).toMatchObject({ total_tva: 4440, total_ht: 38564 })
    expect(a.bilan).toEqual({ attendues: 23000, ecart: -150, retrait: 17850 })
  })

  it('refus : rien d’encaissé, compositions > total, fond laissé > comptées, montant illisible', () => {
    expect(analyserSaisie(saisie(), TAUX, true).erreurs.total).toBeTruthy()
    expect(analyserSaisie(saisie({ wero: '10', compositions: '20' }), TAUX, true).erreurs.compositions).toBeTruthy()
    expect(analyserSaisie(saisie({ especes: '10', especes_comptees: '10', fond_fin: '20' }), TAUX, true).erreurs.fond_fin).toBeTruthy()
    expect(analyserSaisie(saisie({ especes: '10', fond_fin: '5' }), TAUX, true).erreurs.especes_comptees).toBeTruthy()
    const illisible = analyserSaisie(saisie({ wero: '1,234' }), TAUX, true)
    expect(illisible.erreurs.wero).toBeTruthy()
    expect(illisible.erreurs.total).toBeUndefined()
    expect(analyserSaisie(saisie({ lieu: ' ', wero: '5' }), TAUX, true).erreurs.lieu).toBeTruthy()
  })

  it('taux manquant dans les réglages : erreur, jamais de TVA à 0', () => {
    const sansCompo = analyserSaisie(saisie({ wero: '10', compositions: '5' }), { ...TAUX, compositions: null }, true)
    expect(sansCompo.valide).toBe(false)
    expect(sansCompo.totaux).toBeNull()
    expect(analyserSaisie(saisie({ wero: '10' }), { defaut: null, compositions: null }, true).valide).toBe(false)
    // Ferme non assujettie : aucun taux requis
    expect(analyserSaisie(saisie({ wero: '10' }), { defaut: null, compositions: null }, false).totaux)
      .toEqual({ total_ttc: 1000, total_tva: 0, total_ht: 1000, ventilation: [] })
  })

  it('corps de l’appel : modes non nuls, ventilation complète, montants en euros', () => {
    const s = saisie({ especes: '180', wero: '150,04', autre: '40', libelleAutre: ' Bon cadeau ', compositions: '70',
      fond_debut: '50', especes_comptees: '228,50', fond_fin: '50', notes: ' Froid ' })
    const a = analyserSaisie(s, TAUX, true)
    expect(payloadFinDeMarche(s, a, { farm_id: 'f', season_id: 'se', taux: TAUX, assujettie: true })).toEqual({
      farm_id: 'f', season_id: 'se', date: '2026-12-19', channel: 'Marché', lieu: 'Marché de Merville', notes: 'Froid',
      fond_debut: 50, especes_comptees: 228.5, fond_fin: 50,
      encaissements: [{ mode: 'especes', montant: 180 }, { mode: 'wero', montant: 150.04 }, { mode: 'autre', montant: 40, libelle: 'Bon cadeau' }],
      tva: [{ vat_rate_id: 'nt', montant: 300.04 }, { vat_rate_id: 'tr', montant: 70 }],
    })
    const sansFond = saisie({ wero: '5' })
    expect(payloadFinDeMarche(sansFond, analyserSaisie(sansFond, TAUX, false), { farm_id: 'f', season_id: null, id: 'x', taux: TAUX, assujettie: false }))
      .toMatchObject({ id: 'x', fond_debut: 0, especes_comptees: null, fond_fin: null, tva: [] })
    expect(() => payloadFinDeMarche(saisie(), analyserSaisie(saisie(), TAUX, true), { farm_id: 'f', season_id: null, taux: TAUX, assujettie: true })).toThrow()
  })

  it('aller-retour : une session enregistrée se recharge dans le formulaire', () => {
    const s = saisieDepuisSession(session(), VINGT)
    expect(s).toMatchObject({ especes: '180,00', wero: '150,04', cheque: '60,00', autre: '40,00', libelleAutre: 'Bon cadeau',
      compositions: '70,00', fond_debut: '50,00', especes_comptees: '228,50', fond_fin: '50,00' })
    expect(analyserSaisie(s, TAUX, true).total_ttc).toBe(43004)
    expect(formatSaisie(5)).toBe('0,05')
  })
})
