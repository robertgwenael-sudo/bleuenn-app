// Mise en forme des réponses MCP : dates, surfaces, montants en centimes,
// regroupement des semaines, résolution des saisons, planches et cultures.
import { describe, expect, it } from 'vitest'
import type { CultureCatalog, Garden, Season } from '../types'
import { resoudreCulture, resoudrePlanche, resoudreSaison } from './donnees'
import { compte, dateFR, eurosBase, m2, nomSaison, nombreFR, normaliser } from './format'
import { plages, periodeDemandee } from './lecture'

describe('formats', () => {
  it('dates, surfaces et comptes à la française', () => {
    expect(dateFR('2027-03-15')).toBe('15/03/2027')
    expect(dateFR(null)).toBe('—')
    expect(nombreFR(12.5)).toBe('12,5')
    expect(nombreFR(1234567, 0)).toBe('1\u202f234\u202f567')
    expect(m2('4.50')).toBe('4,5 m²')
    expect(compte(null, 'tiges')).toBe('tiges non calculable')
    expect(compte(2300.4, 'tiges')).toBe('2\u202f300 tiges')
  })

  it('montants : passage par les centimes, jamais « 0 € » pour une valeur absente', () => {
    expect(eurosBase('0.1')).toBe('0,10\u00a0€')
    expect(eurosBase(0.1 + 0.2)).toBe('0,30\u00a0€')
    expect(eurosBase('1234.5')).toBe('1\u202f234,50\u00a0€')
    expect(eurosBase(null)).toBe('non calculable')
    expect(eurosBase('')).toBe('non calculable')
  })

  it('noms de saison et normalisation', () => {
    expect(nomSaison({ name: '2027', year: 2027 })).toBe('2027')
    expect(nomSaison({ name: 'Plan B', year: 2027 })).toBe('Plan B (2027)')
    expect(normaliser('  Anémone  Coronaria ')).toBe('anemone coronaria')
  })
})

describe('semaines regroupées en plages', () => {
  it('regroupe les semaines consécutives de même valeur, année écrite si elle change', () => {
    const s = [
      { lundi: '2025-12-29', valeur: '9 m² libres' },
      { lundi: '2026-01-05', valeur: '9 m² libres' },
      { lundi: '2026-01-12', valeur: '4,5 m² libres' },
    ]
    expect(plages(s, '2026')).toEqual([
      'S1 à S2 (du 29/12/2025 au 05/01) : 9 m² libres',
      'S3 (sem. du 12/01) : 4,5 m² libres',
    ])
  })

  it('période : année civile par défaut, bornes complètes exigées', () => {
    expect(periodeDemandee({}, 2027)).toEqual({ debut: '2027-01-01', fin: '2027-12-31' })
    expect(periodeDemandee({ debut: '2027-03-01', fin: '2027-04-01' }, 2027)).toEqual({ debut: '2027-03-01', fin: '2027-04-01' })
    expect(() => periodeDemandee({ debut: '2027-03-01' }, 2027)).toThrow(/debut.*fin/)
    expect(() => periodeDemandee({ debut: '2027-05-01', fin: '2027-04-01' }, 2027)).toThrow(/avant/)
  })
})

describe('résolution des désignations', () => {
  const saisons = [
    { id: '10000000-0000-4000-8000-000000002026', name: '2026', year: 2026, farm_id: 'f1' },
    { id: '10000000-0000-4000-8000-000000002027', name: '2027', year: 2027, farm_id: 'f1' },
    { id: '10000000-0000-4000-8000-000000009027', name: 'Autre ferme', year: 2027, farm_id: 'f2' },
  ] as Season[]

  it('saison par année (ferme courante d’abord), par nom ou par identifiant', () => {
    expect(resoudreSaison(saisons, 2027, 'f1').id).toBe('10000000-0000-4000-8000-000000002027')
    expect(resoudreSaison(saisons, 'autre FERME').farm_id).toBe('f2')
    expect(() => resoudreSaison(saisons, '2027')).toThrow(/ambiguë/)
    expect(() => resoudreSaison(saisons, '1999')).toThrow(/introuvable/)
  })

  const jardins = [
    { id: 'g1', name: 'Jardin du Haut', planches: [{ id: '00000000-0000-4000-8000-0000000000a1', name: 'PL 1' }, { id: 'p2', name: 'PL 2' }] },
    { id: 'g2', name: 'Serre froide', planches: [{ id: 'p3', name: 'PL 1' }] },
  ] as unknown as Garden[]

  it('planche « Jardin / Planche », nom seul s’il est unique, ambiguïté signalée', () => {
    expect(resoudrePlanche(jardins, 'serre FROIDE / pl 1').planche.id).toBe('p3')
    expect(resoudrePlanche(jardins, 'PL 2').jardin.name).toBe('Jardin du Haut')
    expect(() => resoudrePlanche(jardins, 'PL 1')).toThrow(/ambiguë/)
    expect(() => resoudrePlanche(jardins, 'PL 9')).toThrow(/introuvable/)
    expect(resoudrePlanche(jardins, '00000000-0000-4000-8000-0000000000a1').planche.name).toBe('PL 1')
  })

  const catalogue = [
    { id: 'c1', name: 'Zinnia', user_id: null },
    { id: 'c2', name: 'Zinnia', user_id: 'u1' },
    { id: 'c3', name: 'Anémone', user_id: null },
    { id: 'c4', name: 'Anémone de Caen', user_id: null },
  ] as unknown as CultureCatalog[]

  it('culture : nom exact sans accents, copie de l’équipe prioritaire, recherche partielle unique', () => {
    expect(resoudreCulture(catalogue, 'zinnia').id).toBe('c2')
    expect(resoudreCulture(catalogue, 'anemone').id).toBe('c3')
    expect(resoudreCulture(catalogue, 'caen').id).toBe('c4')
    expect(() => resoudreCulture(catalogue, 'tulipe')).toThrow(/introuvable/)
  })
})
