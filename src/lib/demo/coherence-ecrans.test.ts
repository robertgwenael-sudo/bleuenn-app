// ============================================================
// Un même chiffre, le même sur tous les écrans (données de démo)
// ============================================================
// CA et tiges potentiels : tableau de bord = Analytique = récapitulatif du
// Calendrier, pour l'année d'une saison comme pour les 12 mois à venir.
// Quoi semer et Vérification (plantations rattachées à la saison, tout leur
// revenu) : égaux entre eux et au revenu estimé stocké en base.
// Tiges par semaine : Quoi semer = Analytique, plantation par plantation.
// ============================================================
import { describe, expect, it } from 'vitest'
import { pourTestsDemo } from './client'
import { SEASON_2025, SEASON_2026 } from './data'
import {
  avecDatesDeRecolte, bornesSaison, chevauche, contribueALaPeriode, eurosEnCentimes, fenetreMensuelle, ligneVerification,
  lignesQuoiSemer, parJardin, periodeOccupation, potentielDeLaPeriode, previsionnelHebdo, repartitionPrevue, sommeCentimes,
  totaliser, type PlantingPrevision, type PlantingProduction,
} from '../domain'

const pf = () => pourTestsDemo.plantingsFull() as unknown as (PlantingPrevision & PlantingProduction & Record<string, any>)[]
const AUJOURDHUI = '2026-11-22'

describe('CA et tiges potentiels : tableau de bord = Analytique = Calendrier', () => {
  for (const annee of [2025, 2026, 2027]) {
    it(`année ${annee}`, () => {
      const toutes = pf()
      const periode = bornesSaison(annee)
      const dashboard = potentielDeLaPeriode(toutes, periode)
      const analytique = previsionnelHebdo(toutes, periode)
      expect(dashboard.centimes).toBe(analytique.centimes)
      expect(dashboard.tiges).toBe(analytique.tiges)
      // Calendrier « saison » : les lignes affichées contiennent toutes les plantations qui pèsent dans
      // l'année ; le récapitulatif par jardin, sommé, retombe sur le total de l'Analytique.
      const lignes = toutes.filter(p => contribueALaPeriode(p, periode))
      const jardins = new Set(lignes.map(p => p.garden_id))
      const parJardinC = [...jardins].map(g => previsionnelHebdo(lignes.filter(p => p.garden_id === g), periode).centimes)
      expect(sommeCentimes(parJardinC)).toBe(analytique.centimes)
      expect(previsionnelHebdo(lignes, periode).tiges).toBe(analytique.tiges)
    })
  }

  it('12 mois à venir : même fenêtre et même total dans l’Analytique et le Calendrier', () => {
    const toutes = pf()
    const fenetre = fenetreMensuelle(AUJOURDHUI, 12)
    const occupe = (p: PlantingPrevision) => { try { return chevauche(periodeOccupation(p as never), fenetre) } catch { return false } }
    const lignesCalendrier = toutes.filter(p => occupe(p) || contribueALaPeriode(p, fenetre))
    expect(previsionnelHebdo(lignesCalendrier, fenetre).centimes).toBe(previsionnelHebdo(toutes, fenetre).centimes)
    expect(previsionnelHebdo(toutes, fenetre).centimes).toBeGreaterThan(0)
  })

  it('le CA potentiel 2026 n’est pas la somme des revenus estimés de la saison : périmètres différents, explicités à l’écran', () => {
    const toutes = pf()
    const saison = avecDatesDeRecolte(toutes.filter(p => p.season_id === SEASON_2026))
    const revenuSaison = sommeCentimes(saison.map(p => eurosEnCentimes(p.revenu_estime as number)))
    const recoltes2026 = potentielDeLaPeriode(toutes, bornesSaison(2026)).centimes
    // Les deux existent et sont affichés avec leur période ; rien n'impose qu'ils soient égaux
    expect(revenuSaison).toBeGreaterThan(0)
    expect(recoltes2026).toBeGreaterThan(0)
  })
})

describe('Quoi semer = Vérification = revenu estimé en base, pour les plantations d’une saison', () => {
  for (const season of [SEASON_2025, SEASON_2026]) {
    it(season, () => {
      const toutes = pf()
      const datees = avecDatesDeRecolte(toutes)
      const quoiSemer = parJardin(lignesQuoiSemer(datees, { type: 'saison', season_id: season })).total
      const verif = totaliser(toutes.filter(p => p.season_id === season)
        .map(p => ({ p, ...ligneVerification(p) })).filter(l => l.recolteConnue)
        .map(l => ({ production: l.production, planting: l.p })))
      expect(quoiSemer.revenuCentimes).toBe(verif.revenuCentimes)
      expect(quoiSemer.tigesNettes).toBe(verif.tigesNettes)
      const base = sommeCentimes(datees.filter(p => p.season_id === season && p.revenu_estime !== null).map(p => eurosEnCentimes(p.revenu_estime as number)))
      expect(quoiSemer.revenuCentimes).toBe(base)
    })
  }
})

describe('tiges par semaine : Quoi semer = Analytique, plantation par plantation', () => {
  it('toutes les plantations datées de la démo', () => {
    const lignes = lignesQuoiSemer(avecDatesDeRecolte(pf()).filter(p => p.cycle !== 'vivace'), { type: 'tout' })
    let n = 0
    for (const l of lignes) {
      const pr = l.production
      if (pr.tigesParSemaine.etat !== 'ok' || pr.tigesNettes.etat !== 'ok') continue
      const p = l.planting as unknown as PlantingPrevision
      const r = repartitionPrevue({ ...p, tiges_estimees: pr.tigesNettes.valeur })
      expect(r.map(x => x.tiges), `${p.culture_name} ${p.id}`).toEqual(pr.tigesParSemaine.parts)
      n++
    }
    expect(n).toBeGreaterThan(10)
  })
})
