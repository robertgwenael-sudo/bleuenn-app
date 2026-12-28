import { describe, expect, it } from 'vitest'
import { surfacesFerme, surfacesJardin } from './surfaces'

describe('surfaces : planches et surface déclarée des jardins, jamais confondues', () => {
  // Cas relevé par l'audit : Jardin A déclaré 200 m² pour 180 m² de planches, F 90 pour 120.
  const A = { surface_m2: 200, planches: Array.from({ length: 9 }, () => ({ surface_m2: 20 })) }
  const F = { surface_m2: '90', planches: Array.from({ length: 6 }, () => ({ surface_m2: '20.00' })) }

  it('jardin : somme des planches à côté de la surface déclarée', () => {
    expect(surfacesJardin(A)).toEqual({ planches_m2: 180, jardins_m2: 200, nb_planches: 9 })
    expect(surfacesJardin(F)).toEqual({ planches_m2: 120, jardins_m2: 90, nb_planches: 6 })
  })
  it('ferme : 300 m² de planches, 290 m² déclarés', () => {
    expect(surfacesFerme([A, F])).toEqual({ planches_m2: 300, jardins_m2: 290, nb_planches: 15 })
  })
  it('décimales sans bruit flottant (0,1 + 0,2)', () => {
    expect(surfacesFerme([{ surface_m2: null, planches: [{ surface_m2: 0.1 }, { surface_m2: 0.2 }] }]).planches_m2).toBe(0.3)
  })
  it('jardin sans planche : 0 m² cultivable, illisible = erreur', () => {
    expect(surfacesJardin({ surface_m2: 50, planches: [] }).planches_m2).toBe(0)
    expect(() => surfacesJardin({ planches: [{ surface_m2: 'abc' }] })).toThrow(/illisible/)
  })
})
