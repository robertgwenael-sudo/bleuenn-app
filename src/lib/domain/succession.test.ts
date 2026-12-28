import { describe, expect, it } from 'vitest'
import {
  aSurcharge, dateSuccession, decalageParDefaut, joursEffectifs, lireDecalage, lirePrixPlantation,
  lireRendementPlantation, surchargesDe, texteSurcharge, valeurSurcharge,
} from './succession'
import { calculerProduction } from './production'

describe('succession : décalage et date', () => {
  it('propose la durée de récolte de la culture', () => {
    expect(decalageParDefaut(21)).toBe(21)
    expect(decalageParDefaut('28')).toBe(28)
  })
  it('ne devine pas un décalage inconnu', () => {
    expect(decalageParDefaut(null)).toBeNull()
    expect(decalageParDefaut(undefined)).toBeNull()
    expect(decalageParDefaut(0)).toBeNull()
    expect(decalageParDefaut(2.5)).toBeNull()
  })
  it('décale la date de semis, mois et année franchis', () => {
    expect(dateSuccession('2027-03-01', 14)).toBe('2027-03-15')
    expect(dateSuccession('2027-12-20', 21)).toBe('2028-01-10')
    expect(dateSuccession('2028-02-22', 7)).toBe('2028-02-29')
  })
  it('refuse une date ou un décalage invalides', () => {
    expect(() => dateSuccession('2027-02-30', 7)).toThrow()
    expect(() => dateSuccession('2027-03-01', 1.5)).toThrow()
  })
  it('lit un décalage saisi en jours', () => {
    expect(lireDecalage('14')).toBe(14)
    expect(lireDecalage(' 0 ')).toBe(0)
    expect(lireDecalage('')).toBeNull()
    expect(lireDecalage('-7')).toBeNull()
    expect(lireDecalage('1,5')).toBeNull()
  })
})

describe('surcharges : prix par tige', () => {
  it('vide = catalogue (NULL en base)', () => {
    expect(lirePrixPlantation('')).toEqual({ etat: 'catalogue' })
    expect(lirePrixPlantation('  ')).toEqual({ etat: 'catalogue' })
    expect(valeurSurcharge(lirePrixPlantation(''))).toBeNull()
  })
  it('lit la virgule et le point, au centime', () => {
    expect(lirePrixPlantation('0,80')).toEqual({ etat: 'ok', valeur: 0.8 })
    expect(lirePrixPlantation('1.2')).toEqual({ etat: 'ok', valeur: 1.2 })
    expect(lirePrixPlantation(',5')).toEqual({ etat: 'ok', valeur: 0.5 })
    expect(lirePrixPlantation('0,10')).toEqual({ etat: 'ok', valeur: 0.1 })
  })
  it('refuse 0, le négatif, plus de 2 décimales, le texte', () => {
    expect(lirePrixPlantation('0').etat).toBe('invalide')
    expect(lirePrixPlantation('0,00').etat).toBe('invalide')
    expect(lirePrixPlantation('-1').etat).toBe('invalide')
    expect(lirePrixPlantation('0,125').etat).toBe('invalide')
    expect(lirePrixPlantation('abc').etat).toBe('invalide')
    expect(lirePrixPlantation(',').etat).toBe('invalide')
    expect(() => valeurSurcharge(lirePrixPlantation('abc'))).toThrow()
  })
})

describe('surcharges : rendement par plant', () => {
  it('vide = catalogue, valeur décimale lue sans flottant de saisie', () => {
    expect(lireRendementPlantation('')).toEqual({ etat: 'catalogue' })
    expect(lireRendementPlantation('3')).toEqual({ etat: 'ok', valeur: 3 })
    expect(lireRendementPlantation('1,5')).toEqual({ etat: 'ok', valeur: 1.5 })
    expect(lireRendementPlantation('0.25')).toEqual({ etat: 'ok', valeur: 0.25 })
  })
  it('refuse 0 et les saisies illisibles', () => {
    expect(lireRendementPlantation('0').etat).toBe('invalide')
    expect(lireRendementPlantation('1,555').etat).toBe('invalide')
    expect(lireRendementPlantation('2 tiges').etat).toBe('invalide')
  })
})

describe('surcharges : affichage', () => {
  it('repère une surcharge présente', () => {
    expect(aSurcharge(null)).toBe(false)
    expect(aSurcharge(undefined)).toBe(false)
    expect(aSurcharge('')).toBe(false)
    expect(aSurcharge(0.8)).toBe(true)
    expect(aSurcharge('0.80')).toBe(true)
    expect(surchargesDe({ prix_override: 0.8, rendement_override: null })).toEqual({ prix: true, rendement: false })
  })
  it('pré-remplit à la française', () => {
    expect(texteSurcharge(null)).toBe('')
    expect(texteSurcharge(0.8)).toBe('0,8')
    expect(texteSurcharge('1.50')).toBe('1,50')
  })
  it('une surcharge de prix change le revenu estimé (formule du trigger)', () => {
    const base = { surface_m2: 10, rangs_par_planche: 4, espacement_cm: 20, graines_par_plant: 1, rendement: 2, jours_recolte: 21, culture_type: 'RR' as const }
    const catalogue = calculerProduction({ ...base, prix_tige: 0.5 })
    const surcharge = calculerProduction({ ...base, prix_tige: valeurSurcharge(lirePrixPlantation('0,80')) })
    // 200 plants × 2 tiges × 70 % = 280 tiges nettes
    expect(catalogue.revenu).toEqual({ etat: 'ok', centimes: 14000 })
    expect(surcharge.revenu).toEqual({ etat: 'ok', centimes: 22400 })
  })
})

describe('jours effectifs (trigger calc_planting_dates)', () => {
  const cat = { jours_cellule: 30, jours_champ: 60, jours_recolte: 28 }
  it('catalogue sans surcharge', () => {
    expect(joursEffectifs(cat, {}, false)).toEqual({ jc: 30, jch: 60, jr: 28 })
  })
  it('surcharges ; cellule à 0 = catalogue (nullif)', () => {
    expect(joursEffectifs(cat, { jours_cellule_override: 0, jours_champ_override: 70, jours_recolte_override: 14 }, false)).toEqual({ jc: 30, jch: 70, jr: 14 })
    expect(joursEffectifs(cat, { jours_cellule_override: 20 }, false).jc).toBe(20)
  })
  it('plant acheté : pas de cellule ; récolte par défaut du trigger', () => {
    expect(joursEffectifs({ jours_champ: 50 }, {}, true)).toEqual({ jc: 0, jch: 50, jr: 21 })
  })
})
