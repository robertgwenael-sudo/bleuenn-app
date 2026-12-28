import { describe, expect, it } from 'vitest'
import {
  analyserDepot, analyserMouvement, ecartDepot, effetMouvement, fondPropose, lireDepots, ouSontLesEspeces, payloadDepot,
  payloadMouvement, registreEspeces, retraitDe, retraitsADeposer,
  type DepotEspeces, type DepotRetrait, type MouvementCaisse, type SessionEspeces,
} from './especes'

const session = (id: string, date: string, comptees: string | null, fondFin: string | null, lieu = 'Marché de Merville'): SessionEspeces & { notes: string | null } => ({
  id, date, lieu, especes_comptees: comptees, fond_fin: fondFin, created_at: `${date}T17:00:00Z`, notes: null,
})
const mvt = (id: string, date: string, sens: 'apport' | 'sortie', montant: string, libelle = 'x'): MouvementCaisse => ({
  id, farm_id: 'f', date, sens, montant, libelle, created_by: null, created_at: `${date}T09:00:00Z`, updated_at: `${date}T09:00:00Z`,
})
const depot = (id: string, date: string, montant: string, notes: string | null = null): DepotEspeces => ({
  id, farm_id: 'f', date, montant, notes, created_by: null, created_at: `${date}T10:00:00Z`, updated_at: `${date}T10:00:00Z`,
})
const couvre = (depot_id: string, session_id: string): DepotRetrait => ({ depot_id, session_id, farm_id: 'f' })

// s1 : 250 comptées, 50 laissés → retrait 200 ; s2 : 200 / 60 → 140 ; s3 non comptée ; s4 : tout laissé
const S = [
  session('s1', '2026-12-05', '250.00', '50.00'),
  session('s2', '2026-12-12', '200.00', '60.00', 'Marché de Lannion'),
  session('s3', '2026-12-19', null, null),
  session('s4', '2026-12-20', '140.00', '140.00'),
]

describe('retraits', () => {
  it('retrait = comptées − fond laissé, null si l’un manque', () => {
    expect(retraitDe(S[0])).toBe(20000)
    expect(retraitDe(S[2])).toBeNull()
    expect(retraitDe(S[3])).toBe(0)
  })

  it('à déposer : positifs, non couverts, du plus ancien au plus récent', () => {
    const r = retraitsADeposer([...S].reverse(), [])
    expect(r.map(x => [x.session.id, x.montant])).toEqual([['s1', 20000], ['s2', 14000]])
    expect(retraitsADeposer(S, [couvre('d1', 's1')]).map(x => x.session.id)).toEqual(['s2'])
    // Modification du dépôt d1 : ses retraits restent proposés
    expect(retraitsADeposer(S, [couvre('d1', 's1')], { depot: 'd1' }).map(x => x.session.id)).toEqual(['s1', 's2'])
    // Un dépôt du 10/12 ne couvre pas le marché du 12/12
    expect(retraitsADeposer(S, [], { jusquau: '2026-12-10' }).map(x => x.session.id)).toEqual(['s1'])
  })
})

describe('dépôts', () => {
  it('écart = déposé − retraits couverts', () => {
    expect(ecartDepot(34500, [20000, 14000])).toBe(500)
    expect(ecartDepot(33000, [20000, 14000])).toBe(-1000)
    expect(() => ecartDepot(100.5, [])).toThrow()
  })

  it('lecture : retraits couverts, écart, du plus récent au plus ancien', () => {
    const lus = lireDepots([depot('d1', '2026-12-14', '345.00'), depot('d2', '2026-12-22', '10.00')],
      [couvre('d1', 's2'), couvre('d1', 's1')], S)
    expect(lus.map(d => d.depot.id)).toEqual(['d2', 'd1'])
    expect(lus[1]).toMatchObject({ montant: 34500, couvert: 34000, ecart: 500 })
    expect(lus[1].retraits.map(r => r.session.id)).toEqual(['s1', 's2'])
    expect(lus[0]).toMatchObject({ couvert: 0, ecart: 1000 })
  })

  it('une fin de marché couverte introuvable ou sans retrait est signalée, jamais comptée pour 0', () => {
    expect(() => lireDepots([depot('d1', '2026-12-14', '5.00')], [couvre('d1', 'inconnue')], S)).toThrow(/introuvable/)
    expect(() => lireDepots([depot('d1', '2026-12-20', '5.00')], [couvre('d1', 's3')], S)).toThrow(/pas de retrait/)
  })
})

describe('fond au départ proposé, avec les mouvements de caisse', () => {
  const M = [
    mvt('m1', '2026-12-05', 'apport', '20.00'),   // jour du marché s1 : compte pour s1, pas après
    mvt('m2', '2026-12-08', 'apport', '30.00', 'Monnaie retirée à la banque'),
    mvt('m3', '2026-12-10', 'sortie', '12.50', 'Ficelle'),
    mvt('m4', '2026-12-12', 'apport', '5.00'),    // jour du marché s2 : compte pour s2
    mvt('m5', '2026-12-13', 'sortie', '7.00'),
  ]

  it('fond laissé + apports − sorties depuis la dernière fin de marché', () => {
    const f = fondPropose(S, M, 'Marché de Lannion', '2026-12-12', 's2')!
    expect(f.base).toMatchObject({ montant: 5000, date: '2026-12-05' })
    expect(f.mouvements.map(m => m.id)).toEqual(['m2', 'm3', 'm4'])
    expect([f.apports, f.sorties, f.montant]).toEqual([3500, 1250, 5000 + 3500 - 1250])
  })

  it('sans mouvement : le fond laissé, comme avant', () => {
    const f = fondPropose(S, [], 'x', '2026-12-12', 's2')!
    expect(f.montant).toBe(5000)
    expect(f.mouvements).toEqual([])
  })

  it('aucune fin de marché : on part de zéro avec les apports ; rien du tout : null', () => {
    expect(fondPropose([], [], 'x', '2026-12-31')).toBeNull()
    const f = fondPropose([], [mvt('a', '2026-12-01', 'apport', '40.00')], 'x', '2026-12-31')!
    expect([f.base, f.montant]).toEqual([null, 4000])
  })

  it('un mouvement postérieur à la date n’entre pas', () => {
    expect(fondPropose(S, M, 'x', '2026-12-09', null)!.montant).toBe(5000 + 3000)
  })

  it('signale les fins de marché non comptées depuis la base', () => {
    const f = fondPropose(S, M, 'x', '2026-12-21')!
    expect(f.base?.date).toBe('2026-12-20')
    expect(f.nonComptees).toBe(0)
    const g = fondPropose(S.slice(0, 3), [], 'x', '2026-12-21')!
    expect(g.base?.date).toBe('2026-12-12')
    expect(g.nonComptees).toBe(1)
  })

  it('effet d’un mouvement : + apport, − sortie, montant positif exigé', () => {
    expect(effetMouvement({ sens: 'apport', montant: '1.10' })).toBe(110)
    expect(effetMouvement({ sens: 'sortie', montant: 2 })).toBe(-200)
    expect(() => effetMouvement({ sens: 'sortie', montant: 0 })).toThrow()
  })
})

describe('où sont les espèces', () => {
  it('caisse, à déposer, déposé, écart', () => {
    const o = ouSontLesEspeces({
      sessions: S, depots: [depot('d1', '2026-12-14', '205.00')], couvertures: [couvre('d1', 's1')],
      mouvements: [mvt('m', '2026-12-22', 'sortie', '15.00')], date: '2026-12-28',
    })
    expect(o.caisse?.montant).toBe(14000 - 1500)
    expect(o.aDeposer).toMatchObject({ montant: 14000 })
    expect(o.aDeposer.retraits.map(r => r.session.id)).toEqual(['s2'])
    expect(o.depose).toEqual({ montant: 20500, nb: 1 })
    expect(o.ecartDepots).toBe(500)
  })
})

describe('saisie', () => {
  const dispo = retraitsADeposer(S, [])
  it('dépôt : écart en direct, refus', () => {
    const a = analyserDepot({ date: '2026-12-14', montant: '345', notes: '', sessions: ['s1', 's2'] }, dispo)
    expect(a).toMatchObject({ valide: true, montant: 34500, couvert: 34000, ecart: 500 })
    expect(payloadDepot({ date: '2026-12-14', montant: '345', notes: ' n ', sessions: ['s1', 's2'] }, a, { farm_id: 'f' }))
      .toEqual({ farm_id: 'f', date: '2026-12-14', montant: 345, notes: 'n', sessions: ['s1', 's2'] })
    expect(analyserDepot({ date: '2026-12-14', montant: '', notes: '', sessions: [] }, dispo).erreurs).toMatchObject({ montant: expect.any(String), sessions: expect.any(String) })
    expect(analyserDepot({ date: '2026-12-10', montant: '340', notes: '', sessions: ['s1', 's2'] }, dispo).erreurs.sessions).toMatch(/postérieur/)
    expect(analyserDepot({ date: '2026-12-14', montant: '1,234', notes: '', sessions: ['s1'] }, dispo).erreurs.montant).toBe('Montant illisible')
    expect(analyserDepot({ date: '2026-12-14', montant: '10', notes: '', sessions: ['s3'] }, dispo).erreurs.sessions).toBeDefined()
  })

  it('mouvement : contrôles et appel', () => {
    const s = { date: '2026-12-08', sens: 'apport' as const, montant: '30,00', libelle: ' Monnaie ' }
    const a = analyserMouvement(s)
    expect(a.valide).toBe(true)
    expect(payloadMouvement(s, a, { farm_id: 'f', id: 'm1' })).toEqual({ id: 'm1', farm_id: 'f', date: '2026-12-08', sens: 'apport', montant: 30, libelle: 'Monnaie' })
    expect(analyserMouvement({ ...s, libelle: ' ' }).erreurs.libelle).toBeDefined()
    expect(analyserMouvement({ ...s, montant: '-3' }).erreurs.montant).toBeDefined()
  })
})

describe('registre des espèces', () => {
  it('retraits, mouvements et dépôts, dans l’ordre du jour', () => {
    const r = registreEspeces({
      sessions: S, depots: [depot('d1', '2026-12-14', '345.00', 'Bordereau 42')], couvertures: [couvre('d1', 's1'), couvre('d1', 's2')],
      mouvements: [mvt('m', '2026-12-12', 'apport', '5.00', 'Monnaie')],
    })
    expect(r.map(l => [l.date, l.operation])).toEqual([
      ['2026-12-05', 'fin_de_marche'], ['2026-12-12', 'apport'], ['2026-12-12', 'fin_de_marche'], ['2026-12-14', 'depot'],
    ])
    expect(r[0]).toMatchObject({ retire: 20000, deposeLe: '2026-12-14' })
    expect(r[1]).toMatchObject({ caisse: 500, libelle: 'Monnaie' })
    expect(r[3]).toMatchObject({ depose: 34500, couvert: 34000, ecart: 500, notes: 'Bordereau 42' })
    expect(r[3].libelle).toBe('Marché de Merville du 05/12/2026, Marché de Lannion du 12/12/2026')
  })
})
