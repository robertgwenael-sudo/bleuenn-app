import { describe, expect, it } from 'vitest'
import {
  BOM, celluleCsv, echapperChamp, EXPORTS, exportClients, exportJournalDeCaisse, exportCommandes, exportPertes, exportPlanDeCulture,
  exportRecoltes, exportVentesDetaillees, exportVentesParMoisEtCanal, formatCentiemesCsv, formatDateCsv,
  formatMontantCsv, formaterCellule, genererCsv, libelleLigne, neutraliserFormule, nomFichierExport, sommeColonne,
  tableauFormate, type DonneesExport, type PlantationExport, type Tableau, type VenteExport,
} from './exports'
import { chiffreAffaires } from './ventes'

const C1 = '11111111-aaaa-4000-8000-000000000001'
const C2 = '22222222-bbbb-4000-8000-000000000002'

const ventes: VenteExport[] = [
  {
    id: 'aaaaaaaa-0000-4000-8000-000000000001', date: '2026-07-14', channel: 'Fleuriste', client_id: C1,
    total: 51.5, tiges: 0, prix_unitaire: 0,
    lignes: [
      { label: 'Dahlia', unit: 'botte', quantity: 3, stems_per_unit: 10, unit_price: 12, line_total: 36 },
      { label: 'Cosmos', unit: 'tige', quantity: '15', stems_per_unit: 1, unit_price: '0.70' },
      { label: 'Feuillage', unit: 'autre', quantity: 0.5, stems_per_unit: 4, unit_price: 9.99 },
    ],
  },
  // Vente historique, sans lignes : 0,1 × 3 en flottant donnerait 0,30000000000000004
  {
    id: 'bbbbbbbb-0000-4000-8000-000000000002', date: '2026-07-02', channel: 'Marché', client: 'Marché de Landerneau',
    cultures_sold: 'Zinnia, Cosmos', total: 0.3, tiges: 3, prix_unitaire: 0.1, lignes: [],
  },
  {
    id: 'cccccccc-0000-4000-8000-000000000003', date: '2026-08-01', channel: 'Marché', client_id: null,
    total: 20, tiges: 40, prix_unitaire: 0.5, cultures_sold: null, lignes: [],
  },
]
const clients = [
  { id: C1, name: 'Atelier "Rose"; Brest', kind: 'fleuriste' as const, contact_name: 'Anna', phone: '+33 6 12 34 56 78', email: 'a@x.fr', address: '1 rue\nBrest', archived_at: null },
  { id: C2, name: 'Bernard', kind: 'particulier' as const, contact_name: null, phone: null, email: null, address: null, archived_at: '2026-01-01T00:00:00Z' },
]

describe('formats de cellule', () => {
  it('dates JJ/MM/AAAA, et refus d’une date invalide', () => {
    expect(formatDateCsv('2026-07-04')).toBe('04/07/2026')
    expect(() => formatDateCsv('2026-02-30')).toThrow()
    expect(() => formatDateCsv('04/07/2026')).toThrow()
  })
  it('montants en centimes → virgule, deux décimales, sans milliers ni €', () => {
    expect(formatMontantCsv(123450)).toBe('1234,50')
    expect(formatMontantCsv(5)).toBe('0,05')
    expect(formatMontantCsv(-1250)).toBe('-12,50')
    expect(formatMontantCsv(0)).toBe('0,00')
    expect(() => formatMontantCsv(12.5)).toThrow()
  })
  it('décimaux en centièmes : zéros finaux retirés', () => {
    expect(formatCentiemesCsv(250)).toBe('2,5')
    expect(formatCentiemesCsv(200)).toBe('2')
    expect(formatCentiemesCsv(-25)).toBe('-0,25')
  })
  it('jamais de NaN ni d’undefined : la valeur incohérente lève', () => {
    expect(() => formaterCellule('montant', Number.NaN)).toThrow()
    expect(() => formaterCellule('entier', 1.5)).toThrow()
    expect(() => formaterCellule('texte', undefined as unknown as null)).toThrow()
    expect(() => formaterCellule('texte', 12)).toThrow()
    expect(formaterCellule('montant', null)).toBe('')
  })
})

describe('échappement et injection de formules', () => {
  it('guillemets, retours ligne et ; sont entourés de guillemets', () => {
    expect(echapperChamp('simple')).toBe('simple')
    expect(echapperChamp('a;b')).toBe('"a;b"')
    expect(echapperChamp('dit "bonjour"')).toBe('"dit ""bonjour"""')
    expect(echapperChamp('l1\nl2')).toBe('"l1\nl2"')
    expect(echapperChamp('l1\r\nl2')).toBe('"l1\r\nl2"')
  })
  it('préfixe d’une apostrophe les débuts de formule', () => {
    for (const s of ['=SOMME(A1)', '+33 6', '-2', '@cmd', '\tx', '\rx']) expect(neutraliserFormule(s)).toBe(`'${s}`)
    expect(neutraliserFormule('Dahlia = roi')).toBe('Dahlia = roi')
    expect(neutraliserFormule('')).toBe('')
  })
  it('la neutralisation précède l’échappement, et ne touche pas aux nombres', () => {
    expect(celluleCsv('texte', '=HYPERLINK("x";"y")')).toBe('"\'=HYPERLINK(""x"";""y"")"')
    expect(celluleCsv('montant', -1250)).toBe('-12,50')
    expect(celluleCsv('decimal', -50)).toBe('-0,5')
  })
})

describe('genererCsv', () => {
  const t: Tableau = {
    colonnes: [{ titre: 'Date', type: 'date' }, { titre: 'Libellé', type: 'texte' }, { titre: 'Montant (€)', type: 'montant' }],
    lignes: [['2026-07-14', 'a;b', 1050], ['2026-07-15', null, 0]],
  }
  it('BOM, séparateur ;, CRLF, fin de fichier', () => {
    const csv = genererCsv(t)
    expect(csv.startsWith(BOM)).toBe(true)
    expect(csv).toBe(`${BOM}Date;Libellé;Montant (€)\r\n14/07/2026;"a;b";10,50\r\n15/07/2026;;0,00\r\n`)
    expect(csv.replace(/\r\n/g, '')).not.toMatch(/\n/)
  })
  it('refuse une ligne de mauvaise largeur', () => {
    expect(() => genererCsv({ ...t, lignes: [['2026-07-14', 'x']] })).toThrow(/2 cellules pour 3/)
  })
  it('nom de fichier', () => {
    expect(nomFichierExport('ventes-detaillees', '2026-01-01', '2026-12-31')).toBe('bleuenn-ventes-detaillees-2026-01-01_2026-12-31.csv')
    expect(() => nomFichierExport('Ventes/x', '2026-01-01', '2026-12-31')).toThrow()
    expect(() => nomFichierExport('ventes', '2026-13-01', '2026-12-31')).toThrow()
  })
})

describe('ventes détaillées', () => {
  const t = exportVentesDetaillees(ventes, clients)
  it('une ligne par ligne de vente, une ligne par vente historique, triées par date', () => {
    expect(t.lignes).toHaveLength(5)
    expect(t.lignes.map(l => l[0])).toEqual(['2026-07-02', '2026-07-14', '2026-07-14', '2026-07-14', '2026-08-01'])
  })
  it('vente historique : tiges, prix et total d’origine, sans flottant', () => {
    expect(tableauFormate(t)[0]).toEqual(['02/07/2026', '00000002', 'Marché de Landerneau', 'Marché', 'Zinnia, Cosmos', 'Tige', '3', '3', '0,10', '0,30'])
    expect(tableauFormate(t)[4]).toEqual(['01/08/2026', '00000003', '', 'Marché', '', 'Tige', '40', '40', '0,50', '20,00'])
  })
  it('lignes : quantité décimale, tiges et montant arrondi comme la base', () => {
    const [, l1, l2, l3] = tableauFormate(t)
    expect(l1.slice(2)).toEqual(['Atelier "Rose"; Brest', 'Fleuriste', 'Dahlia', 'Botte', '3', '30', '12,00', '36,00'])
    expect(l2.slice(4)).toEqual(['Cosmos', 'Tige', '15', '15', '0,70', '10,50'])
    expect(l3.slice(4)).toEqual(['Feuillage', 'Autre', '0,5', '2', '9,99', '5,00']) // 4,995 → 5,00
  })
  it('la somme de la colonne Montant retombe sur le CA', () => {
    expect(sommeColonne(t, 'Montant (€)')).toBe(chiffreAffaires(ventes))
    expect(sommeColonne(t, 'Montant (€)')).toBe(30 + 5150 + 2000)
  })
})

describe('ventes par mois et par canal', () => {
  it('une ligne par mois × canal, canaux dans l’ordre de l’app, total = CA', () => {
    const t = exportVentesParMoisEtCanal(ventes)
    expect(tableauFormate(t)).toEqual([
      ['2026', '7', 'Juillet', 'Marché', '1', '3', '0,30'],
      ['2026', '7', 'Juillet', 'Fleuriste', '1', '47', '51,50'],
      ['2026', '8', 'Août', 'Marché', '1', '40', '20,00'],
    ])
    expect(sommeColonne(t, 'CA (€)')).toBe(chiffreAffaires(ventes))
  })
})

const plantations: PlantationExport[] = [{
  id: 'dddddddd-0000-4000-8000-000000000004', culture_name: 'Dahlia', garden_name: 'Jardin du haut', planche_name: 'P3',
  surface_m2: 7.5, date_semis: '2026-04-01', date_plantation: '2026-04-01', date_recolte: '2026-07-10', date_fin: '2026-10-15',
  tiges_estimees: 600, revenu_estime: '480.00', season_name: 'Saison 2026',
}]

describe('récoltes, pertes, plan', () => {
  it('récoltes avec jardin et planche, notes protégées', () => {
    const t = exportRecoltes([
      { id: 'r2', planting_id: plantations[0].id, date: '2026-07-20', tiges: 40, quality: 'A', notes: '=1+1' },
      { id: 'r1', planting_id: 'inconnue', date: '2026-07-12', tiges: 10, quality: 'B', notes: null },
    ], plantations)
    expect(tableauFormate(t)).toEqual([
      ['12/07/2026', 'Plantation inconnue', '', '', '10', 'B', ''],
      ['20/07/2026', 'Dahlia', 'Jardin du haut', 'P3', '40', 'A', '=1+1'],
    ])
    expect(genererCsv(t)).toContain(";'=1+1\r\n")
  })
  it('pertes : raison en clair, culture du catalogue ou de la plantation', () => {
    const t = exportPertes([
      { id: 'l1', date: '2026-07-21', planting_id: plantations[0].id, culture_id: null, tiges: 12, reason: 'meteo', notes: 'Grêle' },
      { id: 'l2', date: '2026-07-22', planting_id: null, culture_id: 'cu1', tiges: 5, reason: 'invendu', notes: null },
    ], plantations, [{ id: 'cu1', name: 'Cosmos' }])
    expect(tableauFormate(t)).toEqual([
      ['21/07/2026', 'Dahlia', 'Jardin du haut · P3 · semis du 01/04/2026', '12', 'Météo', 'Grêle'],
      ['22/07/2026', 'Cosmos', '', '5', 'Invendu', ''],
    ])
  })
  it('plan de culture : surface décimale, dates et CA estimé', () => {
    expect(tableauFormate(exportPlanDeCulture(plantations))).toEqual([[
      '00000004', 'Dahlia', 'Jardin du haut', 'P3', '7,5', '01/04/2026', '01/04/2026', '10/07/2026', '15/10/2026', '600', '480,00', 'Saison 2026',
    ]])
  })
})

describe('commandes et clients', () => {
  it('commande : lignes en clair, tiges et montant', () => {
    const t = exportCommandes([{
      id: 'eeeeeeee-0000-4000-8000-000000000005', delivery_date: '2026-09-04', client_id: C1, status: 'livree',
      channel: 'Fleuriste', sale_id: 'x',
      lignes: [
        { label: 'Dahlia', unit: 'botte', quantity: 2, stems_per_unit: 10, unit_price: 12 },
        { label: 'Cosmos', unit: 'tige', quantity: 1.5, stems_per_unit: 1, unit_price: 0.7 },
      ],
    }], clients)
    const [l] = tableauFormate(t)
    expect(l[3]).toBe('Livrée')
    expect(l[5]).toBe('Oui')
    expect(l[7]).toBe(`${libelleLigne({ label: 'Dahlia', unit: 'botte', quantity: 2, stems_per_unit: 10, unit_price: 12 })} | 1,5 × Tige Cosmos à 0,70 € = 1,05 €`)
    expect(l.slice(8)).toEqual(['22', '25,05'])
  })
  it('clients : CA de la période par fiche, téléphone protégé', () => {
    const t = exportClients(clients, ventes)
    expect(tableauFormate(t)).toEqual([
      ['Atelier "Rose"; Brest', 'Fleuriste', 'Anna', '+33 6 12 34 56 78', 'a@x.fr', '1 rue\nBrest', 'Non', '1', '51,50'],
      ['Bernard', 'Particulier', '', '', '', '', 'Oui', '0', '0,00'],
    ])
    const csv = genererCsv(t)
    expect(csv).toContain(`"Atelier ""Rose""; Brest";Fleuriste;Anna;'+33 6 12 34 56 78;a@x.fr;"1 rue\nBrest";Non;1;51,50\r\n`)
  })
})

describe('catalogue', () => {
  it('chaque export se construit et se sérialise sur des données vides', () => {
    const vide: DonneesExport = { ventes: [], clients: [], commandes: [], recoltes: [], pertes: [], plan: [], plantations: [], cultures: [] }
    for (const e of EXPORTS) {
      const csv = genererCsv(e.construire(vide))
      expect(csv.startsWith(BOM)).toBe(true)
      expect(csv.split('\r\n')).toHaveLength(2)
    }
    expect(new Set(EXPORTS.map(e => e.cle)).size).toBe(9)
  })
})

describe('journal de caisse (017)', () => {
  const enc = (session_id: string, mode: 'especes' | 'wero' | 'cheque' | 'autre', montant: string, libelle: string | null = null) =>
    ({ id: `${session_id}-${mode}`, session_id, farm_id: 'f', mode, libelle, montant })
  const base = {
    farm_id: 'f', season_id: 'se', channel: 'Marché' as const, created_by: null, updated_at: '2026-12-19T17:00:00Z', retrait: null,
  }
  const sessions = [
    {
      ...base, id: 's1', sale_id: 'v1', date: '2026-12-19', lieu: 'Marché de Merville', fond_debut: '50.00', especes_comptees: '228.50',
      fond_fin: '50.00', notes: '=SOMME(A1)', created_at: '2026-12-19T17:00:00Z',
      encaissements: [enc('s1', 'especes', '180.00'), enc('s1', 'wero', '150.04'), enc('s1', 'cheque', '60.00'), enc('s1', 'autre', '40.00', 'Bon cadeau')],
      tva: [
        { id: 't1', session_id: 's1', farm_id: 'f', vat_rate_id: 'nt', libelle_tva: 'Fleur non travaillée', taux_tva_pb: 1000, montant_ttc: '360.04' },
        { id: 't2', session_id: 's1', farm_id: 'f', vat_rate_id: 'tr', libelle_tva: 'Fleur travaillée', taux_tva_pb: 2000, montant_ttc: '70.00' },
      ],
    },
    {
      ...base, id: 's2', sale_id: 'v2', date: '2026-12-12', lieu: 'Marché de Locquirec', fond_debut: '0', especes_comptees: null,
      fond_fin: null, notes: null, created_at: '2026-12-12T17:00:00Z',
      encaissements: [enc('s2', 'wero', '55.50')],
      tva: [{ id: 't3', session_id: 's2', farm_id: 'f', vat_rate_id: 'nt', libelle_tva: 'Fleur non travaillée', taux_tva_pb: 1000, montant_ttc: '55.50' }],
    },
  ]

  it('une ligne par fin de marché, colonnes de TVA tirées des taux rencontrés', () => {
    const t = exportJournalDeCaisse(sessions)
    expect(t.colonnes.map(c => c.titre)).toEqual([
      'Date', 'Lieu', 'Canal', 'Espèces (€)', 'Wero (€)', 'Chèque (€)', 'Autre (€)', 'Libellé autre', 'Total TTC (€)', 'Total HT (€)',
      'HT 10 % (€)', 'TVA 10 % (€)', 'HT 20 % (€)', 'TVA 20 % (€)',
      'Total TVA (€)', 'Fond de caisse au départ (€)', 'Espèces comptées (€)', 'Écart de caisse (€)', 'Fond laissé (€)', 'Retrait (€)', 'Notes',
    ])
    expect(tableauFormate(t)).toEqual([
      ['12/12/2026', 'Marché de Locquirec', 'Marché', '0,00', '55,50', '0,00', '0,00', '', '55,50', '50,45', '50,45', '5,05', '', '',
        '5,05', '0,00', '', '', '', '', ''],
      ['19/12/2026', 'Marché de Merville', 'Marché', '180,00', '150,04', '60,00', '40,00', 'Bon cadeau', '430,04', '385,64',
        '327,31', '32,73', '58,33', '11,67', '44,40', '50,00', '228,50', '-1,50', '50,00', '178,50', '=SOMME(A1)'],
    ])
    expect(sommeColonne(t, 'Total TTC (€)')).toBe(43004 + 5550)
    // Injection CSV neutralisée
    expect(genererCsv(t)).toContain(";'=SOMME(A1)\r\n")
  })

  it('période sans fin de marché : en-tête de base seulement', () => {
    expect(exportJournalDeCaisse([]).colonnes).toHaveLength(17)
  })

  it('une vente globale sans tiges apparaît sans unité ni quantité dans les ventes détaillées', () => {
    const t = exportVentesDetaillees([{ id: 'v1', date: '2026-12-19', channel: 'Marché', client: 'Marché de Merville', cultures_sold: 'Fin de marché',
      total: '385.64', tiges: 0, prix_unitaire: 0, lignes: [] }], [])
    expect(tableauFormate(t)[0]).toEqual(['19/12/2026', 'V1', 'Marché de Merville', 'Marché', 'Fin de marché', '', '', '', '', '385,64'])
  })
})
