// Outils MCP rejoués sur le faux client de démo (en mémoire, mêmes triggers
// et même vue plantings_full que la base) : validation, lecture, écriture
// avec résumé avant/après, et remontée des erreurs Supabase telles quelles.
import { beforeAll, describe, expect, it } from 'vitest'
import { createDemoClient } from '../demo/client'
import { DEMO_USER_ID } from '../demo/data'
import { bornesSaison, occupationParSemaine } from '../domain'
import type { ContexteOutil, Db } from './donnees'
import { OUTILS, executerOutil } from './outils'
import { calculables } from './plantations'

const AUJOURDHUI = '2026-11-22'
let ctx: ContexteOutil

async function appeler(nom: string, args: unknown = {}, c: ContexteOutil = ctx) {
  const def = OUTILS.find(o => o.nom === nom)
  if (!def) throw new Error(`outil ${nom} absent`)
  const r = await executerOutil(def, c, args)
  return { texte: r.content.map(x => x.text).join('\n'), erreur: !!r.isError }
}

/** Id de la première ligne « [id …] » d'un texte. */
const premierId = (t: string) => /\[id ([0-9a-f-]{36})\]/.exec(t)?.[1] ?? ''

beforeAll(async () => {
  const db = createDemoClient()
  await db.auth.signInWithPassword({ email: 'demo@bleuenn.exemple', password: 'demo' })
  ctx = { db: db as Db, userId: DEMO_USER_ID, aujourdhui: AUJOURDHUI }
}, 30_000)

describe('catalogue des outils', () => {
  it('expose les 13 outils v1, en français, sans facturation ni suppression de vente', () => {
    expect(OUTILS.map(o => o.nom)).toEqual([
      'lister_saisons', 'lire_plan', 'lire_catalogue', 'disponibilite_surfaces', 'controle_coherence', 'lire_ventes',
      'creer_plantation', 'modifier_plantation', 'dupliquer_plantation', 'arracher_vivace', 'supprimer_plantation',
      'modifier_culture_catalog', 'rattacher_plantations_saison',
    ])
    expect(OUTILS.some(o => /factur|vente/.test(o.nom) && !o.annotations.readOnlyHint)).toBe(false)
    for (const o of OUTILS.slice(0, 6)) expect(o.annotations.readOnlyHint).toBe(true)
    expect(OUTILS.find(o => o.nom === 'supprimer_plantation')!.annotations.destructiveHint).toBe(true)
  })

  it('refuse une entrée invalide avant tout accès à la base', async () => {
    const pasDeBase = { db: null as unknown as Db, userId: 'x', aujourdhui: AUJOURDHUI }
    const r = await appeler('creer_plantation', { planche: 'PL 1', culture: 'Zinnia', date_semis: '01/03/2027', surface_m2: -2 }, pasDeBase)
    expect(r.erreur).toBe(true)
    expect(r.texte).toMatch(/Entrée invalide pour creer_plantation/)
    expect(r.texte).toMatch(/date_semis/)
    expect(r.texte).toMatch(/surface_m2/)
    const r2 = await appeler('modifier_plantation', { id: 'pas-un-uuid' }, pasDeBase)
    expect(r2.erreur).toBe(true)
    const r3 = await appeler('lire_ventes', { canal: 'Internet' }, pasDeBase)
    expect(r3.erreur).toBe(true)
  })
})

describe('lecture', () => {
  it('lister_saisons : saisons civiles, saison active, objectif en euros', async () => {
    const r = await appeler('lister_saisons')
    expect(r.erreur).toBe(false)
    expect(r.texte).toMatch(/- 2026 · saison active/)
    expect(r.texte).toMatch(/objectif de CA 18\s000,00\s€/)
    expect(r.texte).toMatch(/22\/11\/2026/)
  }, 30_000)

  it('lire_plan : plantations de la saison avec dates, identifiants et CA prévu', async () => {
    const r = await appeler('lire_plan', {})
    expect(r.erreur).toBe(false)
    expect(r.texte).toMatch(/^Plan de la saison 2026 :/)
    expect(r.texte).toMatch(/CA prévu : [\d\s]+,\d{2}\s€/)
    expect(premierId(r.texte)).toMatch(/^[0-9a-f-]{36}$/)
    const filtre = await appeler('lire_plan', { culture: 'anemone' })
    expect(filtre.texte).toMatch(/Anémone/)
    expect(filtre.texte).not.toMatch(/Zinnia/)
  }, 30_000)

  it('lire_plan : saison inconnue signalée avec la liste des saisons', async () => {
    const r = await appeler('lire_plan', { saison: 1999 })
    expect(r.erreur).toBe(true)
    expect(r.texte).toMatch(/Saison « 1999 » introuvable\. Saisons visibles : 2025, 2026\./)
  }, 30_000)

  it('lire_catalogue : vivaces avec début de floraison et délai', async () => {
    const r = await appeler('lire_catalogue', { cycle: 'vivace' })
    expect(r.erreur).toBe(false)
    expect(r.texte).toMatch(/Achillée \(vivace/)
    expect(r.texte).toMatch(/début de floraison/)
  }, 30_000)

  it('disponibilite_surfaces : même calcul que la grille Jardins (occupationParSemaine)', async () => {
    const r = await appeler('disponibilite_surfaces', { annee: 2026, detail: 'semaines', indicateur: 'occupes' })
    expect(r.erreur).toBe(false)
    expect(r.texte).toMatch(/Aucun dépassement sur la période/)
    // Recalcul indépendant pour une planche
    const { data: pf } = await ctx.db.from('plantings_full').select('*')
    const p0 = (pf as any[])[0]
    const semaines = occupationParSemaine({ surface_m2: Number(p0.planche_m2) },
      calculables((pf as any[]).filter(p => p.planche_id === p0.planche_id)), bornesSaison(2026))
    const max = Math.max(...semaines.map(s => s.surface_max))
    const ligne = r.texte.split('\n').find(l => l.startsWith(`- ${p0.planche_name} (`))!
    expect(ligne).toBeTruthy()
    expect(ligne).toContain(`${String(Math.round(max * 10) / 10).replace('.', ',')} m² occupés`)
  }, 30_000)

  it('disponibilite_surfaces : période incomplète refusée', async () => {
    const r = await appeler('disponibilite_surfaces', { debut: '2026-01-01' })
    expect(r.erreur).toBe(true)
    expect(r.texte).toMatch(/debut.*fin/)
  }, 30_000)

  it('controle_coherence : rapport en six points, sans rien modifier', async () => {
    const r = await appeler('controle_coherence', {})
    expect(r.erreur).toBe(false)
    for (const n of [1, 2, 3, 4, 5, 6]) expect(r.texte).toMatch(new RegExp(`### ${n}\\.`))
    expect(r.texte).toMatch(/- 2026 : [\d\s]+,\d{2}\s€ prévus/)
  }, 30_000)

  it('lire_ventes : CA HT en centimes formatés, synthèse par canal', async () => {
    const r = await appeler('lire_ventes', { saison: 2026 })
    expect(r.erreur).toBe(false)
    expect(r.texte).toMatch(/CA [\d\s]+,\d{2}\s€ HT/)
    expect(r.texte).toMatch(/Par canal :/)
  }, 30_000)
})

describe('écriture (résumé avant / après, relu en base)', () => {
  let creee = ''

  it('creer_plantation : saison proposée selon l’année de 1re récolte, dates calculées', async () => {
    const plan = await appeler('lire_plan', {})
    const ligne = plan.texte.split('\n').find(l => l.startsWith('- ') && l.includes('[id '))!
    const emplacement = ligne.split(' · ')[1]
    const r = await appeler('creer_plantation', { planche: emplacement, culture: 'Zinnia', date_semis: '2027-03-15', surface_m2: 0.5 })
    expect(r.erreur, r.texte).toBe(false)
    expect(r.texte).toMatch(/^Plantation créée sur /)
    expect(r.texte).toMatch(/semis 15\/03\/2027/)
    expect(r.texte).toMatch(/1re récolte \d{2}\/\d{2}\/2027/)
    expect(r.texte).toMatch(/Première récolte en 2027/)
    creee = premierId(r.texte.replace(/^[\s\S]*?id : /, '[id ').replace(/\n[\s\S]*$/, ']'))
    creee = /id : ([0-9a-f-]{36})/.exec(r.texte)![1]
  }, 30_000)

  it('modifier_plantation : avant / après, dates recalculées par le trigger', async () => {
    const r = await appeler('modifier_plantation', { id: creee, date_semis: '2027-04-01', surface_m2: 0.75 })
    expect(r.erreur, r.texte).toBe(false)
    expect(r.texte).toMatch(/Avant :[\s\S]*semis 15\/03\/2027[\s\S]*Après :[\s\S]*semis 01\/04\/2027/)
    expect(r.texte).toMatch(/0,8 m²|0,75 m²/)
  }, 30_000)

  it('modifier_plantation : rien à modifier = erreur explicite', async () => {
    const r = await appeler('modifier_plantation', { id: creee })
    expect(r.erreur).toBe(true)
    expect(r.texte).toMatch(/Rien à modifier/)
  }, 30_000)

  it('dupliquer_plantation : copie décalée, source intacte', async () => {
    const r = await appeler('dupliquer_plantation', { id: creee, decalage_jours: 14 })
    expect(r.erreur, r.texte).toBe(false)
    expect(r.texte).toMatch(/Source :[\s\S]*semis 01\/04\/2027[\s\S]*Copie :[\s\S]*semis 15\/04\/2027/)
    const copie = [...r.texte.matchAll(/id : ([0-9a-f-]{36})/g)].map(m => m[1]).find(x => x !== creee)!
    const s = await appeler('supprimer_plantation', { id: copie })
    expect(s.erreur, s.texte).toBe(false)
  }, 30_000)

  it('arracher_vivace : refusé pour une annuelle', async () => {
    const r = await appeler('arracher_vivace', { id: creee, date: '2027-08-01' })
    expect(r.erreur).toBe(true)
    expect(r.texte).toMatch(/est une annuelle/)
  }, 30_000)

  it('supprimer_plantation : état avant, puis plantation introuvable', async () => {
    const r = await appeler('supprimer_plantation', { id: creee })
    expect(r.erreur, r.texte).toBe(false)
    expect(r.texte).toMatch(/Plantation supprimée\.[\s\S]*Avant :/)
    const relu = await appeler('modifier_plantation', { id: creee, surface_m2: 1 })
    expect(relu.erreur).toBe(true)
    expect(relu.texte).toMatch(/introuvable/)
  }, 30_000)

  it('arracher_vivace : arrachage puis annulation, état avant / après', async () => {
    const plan = await appeler('lire_plan', { saison: 2025, culture: 'Achillée' })
    const id = premierId(plan.texte)
    const r = await appeler('arracher_vivace', { id, date: '2026-10-15' })
    expect(r.erreur, r.texte).toBe(false)
    expect(r.texte).toMatch(/Avant :[\s\S]*Après :[\s\S]*arrachée le 15\/10\/2026/)
    const a = await appeler('arracher_vivace', { id, date: null })
    expect(a.erreur, a.texte).toBe(false)
    expect(a.texte).toMatch(/Arrachage annulé/)
  }, 30_000)

  it('modifier_culture_catalog : culture système non modifiable (RLS), message explicite', async () => {
    const r = await appeler('modifier_culture_catalog', { culture: 'Zinnia', jours_champ: 70 })
    expect(r.erreur).toBe(true)
    expect(r.texte).toMatch(/catalogue système/)
  }, 30_000)

  it('modifier_culture_catalog : fiche de l’équipe, contrôle 013 puis prix converti au centime', async () => {
    const { data, error } = await ctx.db.from('culture_catalog').insert({
      user_id: DEMO_USER_ID, name: 'Pivoine test MCP', type: 'RU', jours_cellule: 0, jours_champ: 0, jours_recolte: 21,
      rendement_plant: 5, prix_tige: 2.5, espacement_cm: 80, rangs_par_planche: 1, cycle: 'vivace',
    }).select().single()
    expect(error).toBeNull()
    const refus = await appeler('modifier_culture_catalog', { culture: data.id, debut_floraison: '31/02' })
    expect(refus.erreur).toBe(true)
    expect(refus.texte).toMatch(/Fiche refusée[\s\S]*jj\/mm/)
    const r = await appeler('modifier_culture_catalog', { culture: 'Pivoine test MCP', debut_floraison: '20/05', delai_premiere_floraison_jours: 365, prix_tige_euros: '2,80' })
    expect(r.erreur, r.texte).toBe(false)
    expect(r.texte).toMatch(/début de floraison \(jj\/mm\) : — → 20\/05/)
    expect(r.texte).toMatch(/prix à la tige : 2,50\s€ → 2,80\s€/)
  }, 30_000)

  it('rattacher_plantations_saison : saison cible absente signalée, rien déplacé', async () => {
    const r = await appeler('rattacher_plantations_saison', { de: 2026, vers: 2027, selon_annee_de_recolte: true })
    expect(r.erreur).toBe(true)
    expect(r.texte).toMatch(/Saison « 2027 » introuvable/)
  }, 30_000)

  it('rattacher_plantations_saison : vivaces de 2025 rattachées à 2026 selon leur 1re récolte', async () => {
    const r = await appeler('rattacher_plantations_saison', { de: 2025, vers: 2026, selon_annee_de_recolte: true })
    expect(r.erreur, r.texte).toBe(false)
    expect(r.texte).toMatch(/^2 plantations rattachées : 2025 → 2026/)
    const apres = await appeler('controle_coherence', {})
    expect(apres.texte).not.toMatch(/rattachée à 2025/)
  }, 30_000)
})

describe('erreurs Supabase remontées telles quelles', () => {
  /** Faux client : toute requête échoue comme un refus RLS de PostgREST. */
  function clientEnErreur(): Db {
    const erreur = { message: 'permission denied for table team_members', code: '42501', details: null, hint: 'Vérifier les policies' }
    const requete: any = new Proxy({}, {
      get: (_t, prop) => (prop === 'then'
        ? (ok: (v: unknown) => void) => ok({ data: null, error: erreur })
        : () => requete),
    })
    return { from: () => requete, rpc: () => requete } as unknown as Db
  }

  it('lister_saisons rend le message, le code et l’indice', async () => {
    const r = await appeler('lister_saisons', {}, { db: clientEnErreur(), userId: 'u', aujourdhui: AUJOURDHUI })
    expect(r.erreur).toBe(true)
    expect(r.texte).toBe('Échec (vos saisons) : permission denied for table team_members · code 42501 · indice : Vérifier les policies')
  })

  it('une modification filtrée par la RLS (0 ligne) est une erreur, pas un succès silencieux', async () => {
    const { okEcriture } = await import('./erreurs')
    expect(() => okEcriture({ data: [], error: null }, 'modification de la plantation'))
      .toThrow(/0 ligne modifiée au lieu de 1.*RLS/)
  })
})
