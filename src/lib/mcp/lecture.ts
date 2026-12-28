// ============================================================
// Outils de lecture du serveur MCP
// ============================================================
// Chaque fonction renvoie un texte lisible. Les calculs passent par le
// domaine (`src/lib/domain`) : mêmes résultats qu'à l'écran.
// ============================================================

import {
  LIBELLE_CYCLE, SALE_CHANNELS, avecDatesDeRecolte, bornesSaison, conflitsOccupation, cycleDe,
  delaiAConfirmer, estCanalVente, eurosEnCentimes, floraisonARenseigner, formatEuros, lundisEntre,
  occupationParSemaine, plantationsAReclasser, sansDatesDeRecolte, semaineIso, syntheseParCanal,
  syntheseParClient, chiffreAffaires, tigesVente, totalVente,
  type Intervalle, type LigneCalcul, type OccupationSemaine, type VenteCalcul,
} from '../domain'
import type { Garden, PlantingFull, Season } from '../types'
import {
  chargerCatalogue, chargerFerme, chargerJardins, chargerPlantationsFerme, type ContexteOutil,
} from './donnees'
import { ErreurOutil, okListe } from './erreurs'
import { compte, contient, dateFR, emplacement, eurosBase, jourMoisFR, m2, nomSaison, nombreFR, pluriel } from './format'
import { caPrevuListe, calculables, finLisible, lignePlantation, periodeSure } from './plantations'

const objectifCentimes = (s: Season) => (s.revenue_goal === null || s.revenue_goal === undefined ? null : eurosEnCentimes(s.revenue_goal))

// ------------------------------------------------------------
// lister_saisons
// ------------------------------------------------------------
export async function listerSaisons(ctx: ContexteOutil): Promise<string> {
  const f = await chargerFerme(ctx)
  const plantations = await chargerPlantationsFerme(ctx, f.farmId)
  const lignes = f.saisonsFerme.map(s => {
    const n = plantations.filter(p => p.season_id === s.id).length
    const obj = objectifCentimes(s)
    return `- ${nomSaison(s)}${s.is_active ? ' · saison active' : ''} · ${pluriel(n, 'plantation')} · objectif de CA ${obj === null ? 'non renseigné' : formatEuros(obj)} [id ${s.id}]`
  })
  const autres = f.saisons.filter(s => s.farm_id !== f.farmId)
  return [
    `Ferme : ${f.nomFerme ?? f.farmId}`,
    `Aujourd’hui (Paris) : ${dateFR(ctx.aujourdhui)}`,
    '',
    `Saisons (années civiles, du 1er janvier au 31 décembre) :`,
    ...lignes,
    ...(autres.length ? ['', `Autres saisons visibles (autre ferme) : ${autres.map(nomSaison).join(', ')}`] : []),
  ].join('\n')
}

// ------------------------------------------------------------
// lire_plan
// ------------------------------------------------------------
export interface FiltresPlan {
  saison?: string | number
  jardin?: string
  planche?: string
  culture?: string
}

export async function lirePlan(ctx: ContexteOutil, f: FiltresPlan): Promise<string> {
  const ferme = await chargerFerme(ctx, f.saison)
  const toutes = await chargerPlantationsFerme(ctx, ferme.farmId)
  const plan = toutes
    .filter(p => p.season_id === ferme.saison.id)
    .filter(p => !f.jardin || contient(p.garden_name, f.jardin))
    .filter(p => !f.planche || contient(p.planche_name, f.planche) || contient(emplacement(p), f.planche))
    .filter(p => !f.culture || contient(p.culture_name, f.culture))
    .sort((a, b) => emplacement(a).localeCompare(emplacement(b), 'fr', { numeric: true }) || a.date_semis.localeCompare(b.date_semis))

  const filtres = [f.jardin && `jardin « ${f.jardin} »`, f.planche && `planche « ${f.planche} »`, f.culture && `culture « ${f.culture} »`].filter(Boolean)
  const entete = `Plan de la saison ${nomSaison(ferme.saison)}${filtres.length ? `, filtré par ${filtres.join(', ')}` : ''} : ${pluriel(plan.length, 'plantation')}.`
  if (plan.length === 0) return `${entete}\nAucune plantation ne correspond.`

  const datees = avecDatesDeRecolte(plan)
  const sansDates = sansDatesDeRecolte(plan)
  const ca = caPrevuListe(datees)
  const surface = plan.reduce((s, p) => s + Number(p.surface_m2), 0)
  const tiges = datees.reduce((s, p) => s + (Number.isFinite(Number(p.tiges_estimees)) ? Number(p.tiges_estimees) : 0), 0)
  const totaux = [
    `Surface plantée : ${m2(surface)} · tiges estimées : ${compte(tiges, 'tiges')} · CA prévu : ${formatEuros(ca.total)}` +
      (ca.nonCalculables.length ? ` (hors ${pluriel(ca.nonCalculables.length, 'plantation')} au CA non calculable)` : ''),
  ]
  for (const n of ca.nonCalculables) totaux.push(`  CA non calculable : ${n.raison} [id ${n.plantation.id}]`)
  if (sansDates.length) totaux.push(`${pluriel(sansDates.length, 'plantation')} sans dates de récolte (floraison à renseigner) : hors CA prévu.`)

  return [entete, ...totaux, '', ...plan.map(lignePlantation)].join('\n')
}

// ------------------------------------------------------------
// lire_catalogue
// ------------------------------------------------------------
export async function lireCatalogue(ctx: ContexteOutil, f: { recherche?: string; cycle?: string }): Promise<string> {
  const cat = (await chargerCatalogue(ctx))
    .filter(c => !f.recherche || contient(c.name, f.recherche))
    .filter(c => !f.cycle || cycleDe(c) === f.cycle)
  if (cat.length === 0) return 'Aucune culture ne correspond.'
  const lignes = cat.map(c => {
    const cycle = cycleDe(c)
    const parties = [
      `${c.name} (${LIBELLE_CYCLE[cycle].toLowerCase()}, ${c.type})`,
      `cellule ${c.jours_cellule ?? '—'} j, champ ${c.jours_champ ?? '—'} j, récolte ${c.jours_recolte ?? '—'} j`,
      `espacement ${c.espacement_cm ?? '—'} cm, ${c.rangs_par_planche ?? '—'} rangs`,
      `rendement ${c.rendement_plant ?? '—'} tiges/plant, prix ${eurosBase(c.prix_tige)} la tige`,
    ]
    if (cycle !== 'annuelle') {
      parties.push(`début de floraison ${c.debut_floraison ?? 'À RENSEIGNER'}`)
      parties.push(`délai avant 1re floraison ${c.delai_premiere_floraison_jours ?? 'à confirmer (0 retenu)'}${c.delai_premiere_floraison_jours != null ? ' j' : ''}`)
    }
    if (c.premiere_implantation) parties.push(`1re implantation ${c.premiere_implantation}`)
    parties.push(c.user_id ? 'fiche de l’équipe' : 'catalogue système (non modifiable)')
    return `- ${parties.join(' · ')} [id ${c.id}]`
  })
  return [`${pluriel(cat.length, 'culture')} :`, ...lignes].join('\n')
}

// ------------------------------------------------------------
// disponibilite_surfaces
// ------------------------------------------------------------
export type Indicateur = 'libres' | 'occupes' | 'taux'

export interface FiltresDisponibilite {
  debut?: string
  fin?: string
  annee?: number
  jardin?: string
  planche?: string
  indicateur?: Indicateur
  detail?: 'plages' | 'semaines'
}

/** Période demandée : dates explicites, sinon année civile (celle de la saison active par défaut, comme l'écran Jardins). */
export function periodeDemandee(f: { debut?: string; fin?: string; annee?: number }, anneeParDefaut: number): Intervalle {
  if (f.debut || f.fin) {
    if (!f.debut || !f.fin) throw new ErreurOutil('Donnez à la fois « debut » et « fin », ou seulement « annee ».')
    if (f.fin < f.debut) throw new ErreurOutil(`Période invalide : fin (${f.fin}) avant début (${f.debut}).`)
    return { debut: f.debut, fin: f.fin }
  }
  return bornesSaison(f.annee ?? anneeParDefaut)
}

function valeurCase(ind: Indicateur, occupe: number, surface: number): string {
  if (ind === 'occupes') return `${nombreFR(occupe)} m² occupés`
  if (ind === 'taux') return surface > 0 ? `${Math.round(occupe / surface * 100)} % occupé` : '– %'
  const libre = surface - occupe
  return libre < -0.05 ? `${nombreFR(-libre)} m² EN TROP` : `${nombreFR(Math.max(0, libre))} m² libres`
}

/** Regroupe les semaines consécutives de même valeur : « S10 à S14 (02/03 → 05/04) : 4 m² libres ». */
export function plages(semaines: { lundi: string; valeur: string }[], anneeRef?: string): string[] {
  const out: string[] = []
  // L'année n'est écrite que si elle diffère de celle de la période (lundi 29/12/2025, S1 de 2026)
  const jm = (d: string) => (!anneeRef || d.slice(0, 4) === anneeRef ? jourMoisFR(d) : dateFR(d))
  let i = 0
  while (i < semaines.length) {
    let j = i
    while (j + 1 < semaines.length && semaines[j + 1].valeur === semaines[i].valeur) j++
    const a = semaines[i].lundi, b = semaines[j].lundi
    const sa = semaineIso(a).semaine, sb = semaineIso(b).semaine
    out.push(i === j
      ? `S${sa} (sem. du ${jm(a)}) : ${semaines[i].valeur}`
      : `S${sa} à S${sb} (du ${jm(a)} au ${jm(b)}) : ${semaines[i].valeur}`)
    i = j + 1
  }
  return out
}

export async function disponibiliteSurfaces(ctx: ContexteOutil, f: FiltresDisponibilite): Promise<string> {
  const ferme = await chargerFerme(ctx)
  const periode = periodeDemandee(f, ferme.active.year)
  if (lundisEntre(periode).length > 110) throw new ErreurOutil('Période trop longue : deux ans au plus.')
  const [jardins, plantations] = await Promise.all([chargerJardins(ctx, ferme.farmId), chargerPlantationsFerme(ctx, ferme.farmId)])
  const ind: Indicateur = f.indicateur ?? 'libres'
  const ignorees = plantations.filter(p => periodeSure(p) === null)
  const choisis = jardins.filter(g => !f.jardin || contient(g.name, f.jardin))
  let nbConflits = 0
  const blocs: string[] = []
  for (const g of choisis) {
    const planches = (g.planches ?? []).filter(pl => !f.planche || contient(pl.name, f.planche) || contient(`${g.name} / ${pl.name}`, f.planche))
    if (planches.length === 0) continue
    const lignes = planches.map(pl => {
      const semaines: OccupationSemaine[] = occupationParSemaine(
        { surface_m2: Number(pl.surface_m2) }, calculables(plantations.filter(p => p.planche_id === pl.id)), periode)
      if (semaines.some(s => s.conflit)) nbConflits++
      return { pl, semaines }
    })
    const surfaceJardin = planches.reduce((t, pl) => t + Number(pl.surface_m2), 0)
    const lundis = lignes[0].semaines.map(s => s.lundi)
    const totalJardin = lundis.map((lundi, k) => ({
      lundi, valeur: valeurCase(ind, lignes.reduce((t, l) => t + (l.semaines[k]?.surface_max ?? 0), 0), surfaceJardin),
    }))
    blocs.push(`## ${g.name} (${m2(surfaceJardin)})`)
    blocs.push(...formatSemaines('Total du jardin', totalJardin, f.detail, periode.debut.slice(0, 4)))
    for (const { pl, semaines } of lignes) {
      const vals = semaines.map(s => ({ lundi: s.lundi, valeur: valeurCase(ind, s.surface_max, Number(pl.surface_m2)) + (s.conflit ? ' ⚠ dépassement' : '') }))
      blocs.push(...formatSemaines(`${pl.name} (${m2(pl.surface_m2)})`, vals, f.detail, periode.debut.slice(0, 4)))
    }
    blocs.push('')
  }
  if (blocs.length === 0) return 'Aucune planche ne correspond aux filtres.'
  const entete = [
    `Disponibilité des surfaces du ${dateFR(periode.debut)} au ${dateFR(periode.fin)}, par semaine ISO, au plus chargé de chaque semaine (même calcul que la grille de l’écran Jardins).`,
    nbConflits > 0 ? `${pluriel(nbConflits, 'planche')} en dépassement.` : 'Aucun dépassement sur la période.',
  ]
  if (ignorees.length) entete.push(`${pluriel(ignorees.length, 'plantation')} aux dates incomplètes, non comptée${ignorees.length > 1 ? 's' : ''} : ${ignorees.map(p => `${p.culture_name} (${emplacement(p)}) [id ${p.id}]`).join(', ')}.`)
  return [...entete, '', ...blocs].join('\n').trimEnd()
}

function formatSemaines(titre: string, semaines: { lundi: string; valeur: string }[], detail: FiltresDisponibilite['detail'], anneeRef: string): string[] {
  if (detail === 'semaines') {
    return [`- ${titre} : ${semaines.map(s => `S${semaineIso(s.lundi).semaine} ${s.valeur}`).join(' | ')}`]
  }
  const p = plages(semaines, anneeRef)
  return p.length === 1 ? [`- ${titre} : toute la période, ${semaines[0].valeur}`] : [`- ${titre} :`, ...p.map(x => `    ${x}`)]
}

// ------------------------------------------------------------
// controle_coherence
// ------------------------------------------------------------
export async function controleCoherence(ctx: ContexteOutil, f: { saison?: string | number; annee?: number }): Promise<string> {
  const ferme = await chargerFerme(ctx, f.saison)
  const annee = f.annee ?? ferme.saison.year
  const periode = bornesSaison(annee)
  const [jardins, plantations, catalogue] = await Promise.all([
    chargerJardins(ctx, ferme.farmId), chargerPlantationsFerme(ctx, ferme.farmId), chargerCatalogue(ctx),
  ])
  const sections: string[] = [`Contrôle de cohérence de la ferme ${ferme.nomFerme ?? ''} — année ${annee}`.trim(), '']
  let anomalies = 0

  // 1. Conflits de surface
  const conflits = conflitsDeSurface(jardins, plantations, periode)
  anomalies += conflits.length
  sections.push(`### 1. Conflits de surface en ${annee} : ${conflits.length || 'aucun'}`)
  sections.push(...conflits)

  // 2. Dates incomplètes (occupation non calculable)
  const incompletes = plantations.filter(p => periodeSure(p) === null)
  anomalies += incompletes.length
  sections.push('', `### 2. Plantations aux dates incomplètes (occupation non calculable) : ${incompletes.length || 'aucune'}`)
  sections.push(...incompletes.map(lignePlantation))

  // 3. Plantations sans floraison (vivaces et bisannuelles sans début de floraison)
  const sansFloraison = sansDatesDeRecolte(plantations)
  anomalies += sansFloraison.length
  sections.push('', `### 3. Plantations sans dates de récolte (floraison à renseigner) : ${sansFloraison.length || 'aucune'}`)
  sections.push(...sansFloraison.map(lignePlantation))

  // 4. Vivaces et bisannuelles du catalogue sans date
  const utilisees = new Set(plantations.map(p => p.culture_id))
  const aRenseigner = catalogue.filter(c => utilisees.has(c.id) && floraisonARenseigner(c))
  const aConfirmer = catalogue.filter(c => utilisees.has(c.id) && delaiAConfirmer(c))
  anomalies += aRenseigner.length
  sections.push('', `### 4. Vivaces et bisannuelles plantées sans début de floraison au catalogue : ${aRenseigner.length || 'aucune'}`)
  sections.push(...aRenseigner.map(c => `- ${c.name} (${LIBELLE_CYCLE[cycleDe(c)].toLowerCase()}) : début de floraison (jj/mm) à saisir [id ${c.id}]`))
  if (aConfirmer.length) {
    sections.push(`Délai avant 1re floraison à confirmer (calcul avec 0 j) : ${aConfirmer.map(c => c.name).join(', ')}.`)
  }

  // 5. Récoltes rattachées à la mauvaise année
  const nomSaison = new Map(ferme.saisonsFerme.map(s => [s.id, s.name]))
  const aReclasser = plantationsAReclasser(plantations.map(p => ({
    id: p.id, culture_name: p.culture_name, season_id: p.season_id, season_year: p.season_year, date_recolte: p.date_recolte,
  })), ferme.saisonsFerme)
  anomalies += aReclasser.length
  sections.push('', `### 5. Plantations rattachées à une autre année que celle de leur première récolte : ${aReclasser.length || 'aucune'}`)
  for (const r of aReclasser) {
    const p = plantations.find(x => x.id === r.planting_id)!
    sections.push(`- ${r.culture_name} (${emplacement(p)}) : 1re récolte le ${dateFR(r.date_recolte)}, rattachée à ${nomSaison.get(r.saison_actuelle) ?? r.saison_actuelle} → ` +
      (r.saison_cible ? `à rattacher à ${nomSaison.get(r.saison_cible)}` : `la ferme n’a pas de saison ${r.annee_cible}`) + ` [id ${r.planting_id}]`)
  }
  if (aReclasser.length) sections.push('Correction : rattacher_plantations_saison (avec selon_annee_de_recolte), après accord de l’utilisatrice.')

  // 6. CA prévu par saison
  sections.push('', '### 6. CA prévu par saison (plantations datées de la saison)')
  for (const s of ferme.saisonsFerme) {
    const ps = plantations.filter(p => p.season_id === s.id)
    const ca = caPrevuListe(avecDatesDeRecolte(ps))
    const obj = objectifCentimes(s)
    const ecart = obj === null ? 'objectif non renseigné' : `objectif ${formatEuros(obj)}, écart ${formatEuros(ca.total - obj)}`
    sections.push(`- ${s.name} : ${formatEuros(ca.total)} prévus sur ${pluriel(ps.length, 'plantation')} · ${ecart}` +
      (ca.nonCalculables.length ? ` · ${pluriel(ca.nonCalculables.length, 'plantation')} au CA non calculable (${ca.nonCalculables.map(n => n.plantation.culture_name).join(', ')})` : ''))
    anomalies += ca.nonCalculables.length
  }

  sections.splice(1, 0, anomalies === 0 ? 'Aucune anomalie.' : `${pluriel(anomalies, 'point')} à regarder.`)
  return sections.join('\n')
}

function conflitsDeSurface(jardins: Garden[], plantations: PlantingFull[], periode: Intervalle): string[] {
  const out: string[] = []
  for (const g of jardins) {
    for (const pl of g.planches ?? []) {
      const ps = calculables(plantations.filter(p => p.planche_id === pl.id))
      for (const c of conflitsOccupation({ surface_m2: Number(pl.surface_m2) }, ps, periode)) {
        out.push(`- ${g.name} / ${pl.name} (${m2(pl.surface_m2)}) du ${dateFR(c.debut)} au ${finLisible(c.fin)} : ${m2(c.surface_occupee)} en place, ${m2(c.depassement_m2)} en trop — ` +
          c.plantings.map(p => `${p.culture_name} ${m2(p.surface_m2)} [id ${p.id}]`).join(', '))
      }
    }
  }
  return out
}

// ------------------------------------------------------------
// lire_ventes
// ------------------------------------------------------------
export interface FiltresVentes {
  debut?: string
  fin?: string
  saison?: string | number
  canal?: string
  client?: string
  limite?: number
}

interface LigneVente extends LigneCalcul { sale_id: string }
type VenteLue = VenteCalcul & { total_ttc?: string | number | null; cultures_sold?: string | null }

export async function lireVentes(ctx: ContexteOutil, f: FiltresVentes): Promise<string> {
  if (f.canal && !estCanalVente(f.canal)) throw new ErreurOutil(`Canal « ${f.canal} » inconnu. Canaux : ${SALE_CHANNELS.join(', ')}.`)
  const ferme = await chargerFerme(ctx, f.saison)
  // Par défaut : l'année de la saison choisie (active sinon), comme une saison civile
  const periode: Intervalle = f.debut || f.fin
    ? periodeDemandee(f, ferme.saison.year)
    : bornesSaison(ferme.saison.year)
  let q = ctx.db.from('sales').select('*')
    .in('season_id', ferme.saisonsFerme.map(s => s.id))
    .gte('date', periode.debut).lte('date', periode.fin)
  if (f.canal) q = q.eq('channel', f.canal)
  const ventes = okListe<VenteLue>(await q.order('date', { ascending: false }), 'les ventes')
  const clients = okListe<{ id: string; name: string }>(await ctx.db.from('clients').select('id, name').order('name'), 'les clients')
  const nomClient = new Map(clients.map(c => [c.id, c.name]))
  const libelleClient = (v: VenteLue) => (v.client_id ? nomClient.get(v.client_id) ?? 'client inconnu' : v.client?.trim() || 'sans client')
  const filtrees = f.client ? ventes.filter(v => contient(libelleClient(v), f.client!)) : ventes

  // Lignes de vente, par paquets (l'URL de PostgREST a une longueur limitée)
  const ids = filtrees.map(v => v.id)
  const lignes: LigneVente[] = []
  for (let i = 0; i < ids.length; i += 150) {
    lignes.push(...okListe<LigneVente>(await ctx.db.from('sale_lines').select('*').in('sale_id', ids.slice(i, i + 150)), 'les lignes de vente'))
  }
  const avecLignes: VenteLue[] = filtrees.map(v => ({ ...v, lignes: lignes.filter(l => l.sale_id === v.id) }))

  const titre = `Ventes du ${dateFR(periode.debut)} au ${dateFR(periode.fin)}${f.canal ? `, canal ${f.canal}` : ''}${f.client ? `, client « ${f.client} »` : ''}`
  if (avecLignes.length === 0) return `${titre} : aucune vente.`
  const ca = chiffreAffaires(avecLignes)
  const tiges = avecLignes.reduce((s, v) => s + tigesVente(v), 0)
  const limite = f.limite ?? 50
  const out = [
    `${titre} : ${pluriel(avecLignes.length, 'vente')}, CA ${formatEuros(ca)} HT, ${compte(tiges, 'tiges')}.`,
    '',
    'Par canal :',
    ...syntheseParCanal(avecLignes).map(s => `- ${s.libelle} : ${formatEuros(s.total_centimes)} (${pluriel(s.nb_ventes, 'vente')}, ${Math.round(s.part * 100)} %)`),
    '',
    'Par client (10 premiers) :',
    ...syntheseParClient(avecLignes, clients).slice(0, 10).map(s => `- ${s.libelle} : ${formatEuros(s.total_centimes)} (${pluriel(s.nb_ventes, 'vente')})`),
    '',
    `Détail${avecLignes.length > limite ? ` (${limite} plus récentes sur ${avecLignes.length})` : ''} :`,
    ...avecLignes.slice(0, limite).map(v => {
      const ttc = v.total_ttc === null || v.total_ttc === undefined ? '' : ` (TTC ${eurosBase(v.total_ttc)})`
      const quoi = v.lignes?.length ? Array.from(new Set(v.lignes.map(l => l.label))).join(', ') : (v.cultures_sold ?? '')
      return `- ${dateFR(v.date)} · ${v.channel} · ${libelleClient(v)} · ${quoi || '—'} · ${compte(tigesVente(v), 'tiges')} · ${formatEuros(totalVente(v))} HT${ttc} [id ${v.id}]`
    }),
  ]
  return out.join('\n')
}
