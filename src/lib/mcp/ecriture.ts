// ============================================================
// Outils d'écriture du serveur MCP
// ============================================================
// Toutes les écritures passent par le client de l'utilisateur : la RLS
// décide. Chaque réponse donne l'état AVANT et APRÈS, relu en base (vue
// `plantings_full`, dates recalculées par le trigger), et signale les
// conflits de surface comme l'écran (alerte, jamais un refus).
// ============================================================

import {
  ajouterJours, centimesEnEuros, conflitsSiAjout, cycleDe, dateRecoltePrevue, erreursFicheCycle, estDateValide, eurosEnCentimes,
  plantationsAReclasser, phraseRattachement, saisonProposee, type FicheCycle,
} from '../domain'
import type { CultureCatalog, PlantingFull, Season } from '../types'
import {
  chargerCatalogue, chargerFerme, chargerJardins, chargerPlantation, chargerPlantationsFerme, estUuid,
  resoudreCulture, resoudrePlanche, resoudreSaison, type ContexteOutil, type Ferme,
} from './donnees'
import { ErreurOutil, okEcriture, okListe, okValeur } from './erreurs'
import { dateFR, eurosBase, m2, pluriel } from './format'
import { calculables, fichePlantation, finLisible, periodeSure } from './plantations'

// ------------------------------------------------------------
// Aides communes
// ------------------------------------------------------------
function exigerDate(d: string, nom: string): string {
  if (!estDateValide(d)) throw new ErreurOutil(`${nom} invalide : « ${d} » (format AAAA-MM-JJ attendu).`)
  return d
}

/** Saison choisie, ou proposée selon l'année de première récolte (règle de Marine, 016). */
function saisonPourPlantation(
  ferme: Ferme, culture: CultureCatalog, dateSemis: string, choisie: string | number | undefined,
  o: { achat_plant?: boolean; jours_cellule_override?: number | null; jours_champ_override?: number | null },
): { saison: Season; phrase: string } {
  if (choisie !== undefined && String(choisie).trim() !== '') {
    const s = resoudreSaison(ferme.saisonsFerme, choisie, ferme.farmId)
    return { saison: s, phrase: `Saison choisie : ${s.name}.` }
  }
  const p = saisonProposee(dateRecoltePrevue(dateSemis, culture, o), ferme.saisonsFerme, ferme.active)
  const saison = ferme.saisonsFerme.find(s => s.id === p.saison?.id) ?? ferme.active
  return { saison, phrase: phraseRattachement(p) }
}

/** Alertes de surface sur la planche après écriture (n'empêchent rien, comme l'écran). */
async function alertesSurface(ctx: ContexteOutil, farmId: string, p: PlantingFull): Promise<string[]> {
  const out: string[] = []
  if (Number(p.surface_m2) > Number(p.planche_m2) + 1e-9) {
    out.push(`⚠ La plantation (${m2(p.surface_m2)}) est plus grande que la planche (${m2(p.planche_m2)}).`)
  }
  if (periodeSure(p) === null) {
    out.push('Occupation non calculable (dates de récolte inconnues) : vérifiez le début de floraison au catalogue.')
    return out
  }
  const planche = okListe<PlantingFull>(
    await ctx.db.from('plantings_full').select('*').eq('farm_id', farmId).eq('planche_id', p.planche_id), 'les plantations de la planche')
  for (const c of conflitsSiAjout({ surface_m2: Number(p.planche_m2) }, calculables(planche), p)) {
    out.push(`⚠ Conflit de surface du ${dateFR(c.debut)} au ${finLisible(c.fin)} : ${m2(c.surface_occupee)} en place pour ${m2(c.surface_planche)} (${m2(c.depassement_m2)} en trop) avec ` +
      c.plantings.filter(x => x.id !== p.id).map(x => `${x.culture_name} ${m2(x.surface_m2)} [id ${x.id}]`).join(', '))
  }
  return out
}

/** Rappel si la saison n'est pas celle de l'année de première récolte. */
function rappelRattachement(p: PlantingFull): string[] {
  if (!p.date_recolte) return []
  const annee = Number(p.date_recolte.slice(0, 4))
  return annee === Number(p.season_year)
    ? []
    : [`Note : 1re récolte en ${annee}, mais rattachée à la saison ${p.season_name} (${p.season_year}). Pour la déplacer : rattacher_plantations_saison.`]
}

function reponse(titre: string, avant: PlantingFull | null, apres: PlantingFull | null, notes: string[]): string {
  return [
    titre,
    ...(avant ? ['', 'Avant :', fichePlantation(avant)] : []),
    ...(apres ? ['', avant ? 'Après :' : 'Plantation :', fichePlantation(apres)] : []),
    ...(notes.length ? ['', ...notes] : []),
  ].join('\n')
}

/** Colonnes d'entrée d'une plantation (le reste est calculé par le trigger). */
const COLONNES_SAISIE = [
  'planche_id', 'culture_id', 'surface_m2', 'date_semis', 'achat_plant', 'jours_cellule_override',
  'jours_champ_override', 'jours_recolte_override', 'rendement_override', 'prix_override', 'notes',
] as const

// ------------------------------------------------------------
// creer_plantation
// ------------------------------------------------------------
export interface EntreeCreation {
  planche: string
  culture: string
  date_semis: string
  surface_m2: number
  achat_plant?: boolean
  saison?: string | number
  notes?: string
}

export async function creerPlantation(ctx: ContexteOutil, e: EntreeCreation): Promise<string> {
  exigerDate(e.date_semis, 'Date de semis')
  const ferme = await chargerFerme(ctx)
  const [jardins, catalogue] = await Promise.all([chargerJardins(ctx, ferme.farmId), chargerCatalogue(ctx)])
  const { planche, jardin } = resoudrePlanche(jardins, e.planche)
  const culture = resoudreCulture(catalogue, e.culture)
  const { saison, phrase } = saisonPourPlantation(ferme, culture, e.date_semis, e.saison, { achat_plant: e.achat_plant })
  const ligne: Record<string, unknown> = {
    planche_id: planche.id, culture_id: culture.id, season_id: saison.id,
    date_semis: e.date_semis, surface_m2: e.surface_m2,
  }
  if (e.achat_plant) ligne.achat_plant = true
  if (e.notes) ligne.notes = e.notes
  const cree = okValeur<{ id: string }>(await ctx.db.from('plantings').insert(ligne).select('id').single(), 'ajout de la plantation')
  const apres = await chargerPlantation(ctx, cree.id)
  return reponse(`Plantation créée sur ${jardin.name} / ${planche.name}.`, null, apres,
    [phrase, ...rappelRattachement(apres), ...(await alertesSurface(ctx, ferme.farmId, apres))])
}

// ------------------------------------------------------------
// modifier_plantation
// ------------------------------------------------------------
export interface EntreeModification {
  id: string
  date_semis?: string
  surface_m2?: number
  culture?: string
  planche?: string
  achat_plant?: boolean
  saison?: string | number
  notes?: string | null
}

export async function modifierPlantation(ctx: ContexteOutil, e: EntreeModification): Promise<string> {
  const avant = await chargerPlantation(ctx, e.id)
  const ferme = await chargerFerme(ctx, avant.season_id)
  const maj: Record<string, unknown> = {}
  if (e.date_semis !== undefined) maj.date_semis = exigerDate(e.date_semis, 'Date de semis')
  if (e.surface_m2 !== undefined) maj.surface_m2 = e.surface_m2
  if (e.achat_plant !== undefined) maj.achat_plant = e.achat_plant
  if (e.notes !== undefined) maj.notes = e.notes
  if (e.culture !== undefined) maj.culture_id = resoudreCulture(await chargerCatalogue(ctx), e.culture).id
  if (e.planche !== undefined) maj.planche_id = resoudrePlanche(await chargerJardins(ctx, ferme.farmId), e.planche).planche.id
  const cible = e.saison !== undefined ? resoudreSaison(ferme.saisonsFerme, e.saison, ferme.farmId) : null
  const changeSaison = !!cible && cible.id !== avant.season_id
  if (Object.keys(maj).length === 0 && !changeSaison) throw new ErreurOutil('Rien à modifier : précisez au moins un champ.')
  if (maj.date_semis && avant.arrachee_le && String(maj.date_semis) > avant.arrachee_le) {
    throw new ErreurOutil(`La date de semis (${dateFR(String(maj.date_semis))}) serait après l’arrachage (${dateFR(avant.arrachee_le)}).`)
  }

  const notes: string[] = []
  // Changement de saison d'abord, par la fonction SQL atomique (tâches du plan comprises)
  if (changeSaison) {
    okValeur(await ctx.db.rpc('reclasser_plantations', { p_from: avant.season_id, p_to: cible!.id, p_ids: [avant.id] }), 'changement de saison')
    notes.push(`Saison : ${avant.season_name} → ${cible!.name} (tâches du plan déplacées avec la plantation).`)
  }
  if (Object.keys(maj).length > 0) {
    try {
      okEcriture(await ctx.db.from('plantings').update(maj).eq('id', avant.id).select('id'), 'modification de la plantation')
    } catch (err) {
      if (changeSaison) throw new ErreurOutil(`${(err as Error).message}\nAttention : le changement de saison, lui, a été enregistré.`)
      throw err
    }
  }
  const apres = await chargerPlantation(ctx, avant.id)
  notes.push(...rappelRattachement(apres), ...(await alertesSurface(ctx, ferme.farmId, apres)))
  return reponse('Plantation modifiée.', avant, apres, notes)
}

// ------------------------------------------------------------
// dupliquer_plantation
// ------------------------------------------------------------
export interface EntreeDuplication {
  id: string
  decalage_jours: number
  planche?: string
  surface_m2?: number
  saison?: string | number
}

export async function dupliquerPlantation(ctx: ContexteOutil, e: EntreeDuplication): Promise<string> {
  const source = await chargerPlantation(ctx, e.id)
  const ferme = await chargerFerme(ctx, source.season_id)
  const brut = okValeur<Record<string, unknown>>(await ctx.db.from('plantings').select('*').eq('id', source.id).single(), 'la plantation source')
  const ligne: Record<string, unknown> = {}
  for (const c of COLONNES_SAISIE) if (c in brut && brut[c] !== undefined) ligne[c] = brut[c]
  const dateSemis = ajouterJours(source.date_semis, e.decalage_jours)
  ligne.date_semis = dateSemis
  if (e.surface_m2 !== undefined) ligne.surface_m2 = e.surface_m2
  if (e.planche !== undefined) ligne.planche_id = resoudrePlanche(await chargerJardins(ctx, ferme.farmId), e.planche).planche.id
  const culture = resoudreCulture(await chargerCatalogue(ctx), source.culture_id)
  const { saison, phrase } = saisonPourPlantation(ferme, culture, dateSemis, e.saison, {
    achat_plant: !!source.achat_plant, jours_cellule_override: source.jours_cellule_override, jours_champ_override: source.jours_champ_override,
  })
  ligne.season_id = saison.id
  const cree = okValeur<{ id: string }>(await ctx.db.from('plantings').insert(ligne).select('id').single(), 'duplication de la plantation')
  const apres = await chargerPlantation(ctx, cree.id)
  const notes = [phrase]
  if (cycleDe(source) === 'vivace' && !source.arrachee_le) notes.push('Note : la source est une vivace en place ; elle fleurit déjà chaque année sans être dupliquée.')
  notes.push(...rappelRattachement(apres), ...(await alertesSurface(ctx, ferme.farmId, apres)))
  return reponse(`Plantation dupliquée (semis décalé de ${e.decalage_jours} j).`, source, apres, notes)
    .replace('\nAvant :\n', '\nSource :\n').replace('\nAprès :\n', '\nCopie :\n')
}

// ------------------------------------------------------------
// arracher_vivace
// ------------------------------------------------------------
export async function arracherVivace(ctx: ContexteOutil, e: { id: string; date: string | null }): Promise<string> {
  const avant = await chargerPlantation(ctx, e.id)
  if (cycleDe(avant) === 'annuelle') {
    throw new ErreurOutil(`${avant.culture_name} est une annuelle : elle libère la planche à sa date de fin (${dateFR(avant.date_fin)}). Pour l’écourter, modifiez la plantation.`)
  }
  if (e.date !== null) {
    exigerDate(e.date, 'Date d’arrachage')
    if (e.date < avant.date_semis) throw new ErreurOutil(`L’arrachage (${dateFR(e.date)}) ne peut précéder la plantation (${dateFR(avant.date_semis)}).`)
  }
  okEcriture(await ctx.db.from('plantings').update({ arrachee_le: e.date }).eq('id', avant.id).select('id'), 'arrachage')
  const apres = await chargerPlantation(ctx, avant.id)
  return reponse(e.date ? `Arrachage enregistré au ${dateFR(e.date)} : la planche est libre à partir du lendemain.` : 'Arrachage annulé : la vivace est de nouveau en place.', avant, apres, [])
}

// ------------------------------------------------------------
// supprimer_plantation
// ------------------------------------------------------------
export async function supprimerPlantation(ctx: ContexteOutil, e: { id: string; supprimer_aussi_les_recoltes?: boolean }): Promise<string> {
  const avant = await chargerPlantation(ctx, e.id)
  const [recoltes, taches] = await Promise.all([
    ctx.db.from('harvests').select('id').eq('planting_id', avant.id),
    ctx.db.from('tasks').select('id').eq('planting_id', avant.id),
  ])
  const nbRecoltes = okListe(recoltes, 'les récoltes de la plantation').length
  const nbTaches = okListe(taches, 'les tâches de la plantation').length
  if (nbRecoltes > 0 && !e.supprimer_aussi_les_recoltes) {
    throw new ErreurOutil(`${pluriel(nbRecoltes, 'récolte')} saisie${nbRecoltes > 1 ? 's' : ''} sur cette plantation serai${nbRecoltes > 1 ? 'en' : ''}t supprimée${nbRecoltes > 1 ? 's' : ''} avec elle. ` +
      'Rien n’a été supprimé. Pour confirmer, relancez avec supprimer_aussi_les_recoltes = true, après accord explicite de l’utilisatrice.')
  }
  okEcriture(await ctx.db.from('plantings').delete().eq('id', avant.id).select('id'), 'suppression de la plantation')
  const notes = [`Supprimées avec elle : ${pluriel(nbRecoltes, 'récolte')}, ${pluriel(nbTaches, 'tâche')}.`]
  return reponse('Plantation supprimée.', avant, null, notes)
}

// ------------------------------------------------------------
// modifier_culture_catalog
// ------------------------------------------------------------
export interface EntreeCulture {
  culture: string
  jours_cellule?: number
  jours_champ?: number
  jours_recolte?: number
  espacement_cm?: number
  rangs_par_planche?: number
  rendement_plant?: number
  prix_tige_euros?: string | number
  cycle?: 'annuelle' | 'bisannuelle' | 'vivace'
  debut_floraison?: string | null
  delai_premiere_floraison_jours?: number | null
}

const LIBELLES_CULTURE: Record<string, string> = {
  jours_cellule: 'jours en cellule', jours_champ: 'jours au champ', jours_recolte: 'jours de récolte',
  espacement_cm: 'espacement (cm)', rangs_par_planche: 'rangs par planche', rendement_plant: 'rendement (tiges/plant)',
  prix_tige: 'prix à la tige', cycle: 'cycle', debut_floraison: 'début de floraison (jj/mm)',
  delai_premiere_floraison_jours: 'délai avant 1re floraison (j)',
}

export async function modifierCultureCatalogue(ctx: ContexteOutil, e: EntreeCulture): Promise<string> {
  const avant = resoudreCulture(await chargerCatalogue(ctx), e.culture)
  const maj: Record<string, unknown> = {}
  for (const k of ['jours_cellule', 'jours_champ', 'jours_recolte', 'espacement_cm', 'rangs_par_planche', 'rendement_plant', 'cycle', 'debut_floraison', 'delai_premiere_floraison_jours'] as const) {
    if (e[k] !== undefined) maj[k] = e[k]
  }
  if (e.prix_tige_euros !== undefined) {
    let c: number
    try { c = eurosEnCentimes(e.prix_tige_euros) } catch (err) { throw new ErreurOutil((err as Error).message) }
    if (c < 0) throw new ErreurOutil('Le prix à la tige ne peut pas être négatif.')
    maj.prix_tige = centimesEnEuros(c)
  }
  if (Object.keys(maj).length === 0) throw new ErreurOutil('Rien à modifier : précisez au moins un champ.')
  if (!avant.user_id) {
    throw new ErreurOutil(`${avant.name} appartient au catalogue système, que la RLS ne permet pas de modifier. Créez une fiche de l’équipe depuis l’écran Catalogue.`)
  }
  const fiche = { ...avant, ...maj } as unknown as FicheCycle
  const erreurs = erreursFicheCycle({ ...fiche, jours_cellule: Number(fiche.jours_cellule ?? 0), jours_champ: Number(fiche.jours_champ), jours_recolte: Number(fiche.jours_recolte ?? 21) })
  if (erreurs.length) throw new ErreurOutil(`Fiche refusée, rien n’a été modifié :\n- ${erreurs.join('\n- ')}`)

  const [apres] = okEcriture<CultureCatalog>(
    await ctx.db.from('culture_catalog').update(maj).eq('id', avant.id).select('*'), 'modification de la culture')
  const diff = Object.keys(maj).map(k => {
    const fmt = (v: unknown) => (k === 'prix_tige' ? eurosBase(v as number) : v === null || v === undefined ? '—' : String(v))
    return `- ${LIBELLES_CULTURE[k] ?? k} : ${fmt((avant as unknown as Record<string, unknown>)[k])} → ${fmt((apres as unknown as Record<string, unknown>)[k])}`
  })
  const ferme = await chargerFerme(ctx)
  const touchees = (await chargerPlantationsFerme(ctx, ferme.farmId)).filter(p => p.culture_id === avant.id)
  return [
    `Culture « ${avant.name} » modifiée [id ${avant.id}] :`,
    ...diff,
    '',
    touchees.length
      ? `${pluriel(touchees.length, 'plantation')} de la ferme utilise${touchees.length > 1 ? 'nt' : ''} cette culture : dates et estimations recalculées en base (relire avec lire_plan).`
      : 'Aucune plantation de la ferme n’utilise cette culture.',
  ].join('\n')
}

// ------------------------------------------------------------
// rattacher_plantations_saison
// ------------------------------------------------------------
export interface EntreeRattachement {
  de: string | number
  vers: string | number
  ids?: string[]
  selon_annee_de_recolte?: boolean
}

export async function rattacherPlantationsSaison(ctx: ContexteOutil, e: EntreeRattachement): Promise<string> {
  const ferme = await chargerFerme(ctx, e.de)
  const de = ferme.saison
  const vers = resoudreSaison(ferme.saisonsFerme, e.vers, ferme.farmId)
  if (de.id === vers.id) throw new ErreurOutil('Saisons source et cible identiques.')
  const plantations = (await chargerPlantationsFerme(ctx, ferme.farmId)).filter(p => p.season_id === de.id)
  let ids: string[]
  if (e.ids && e.ids.length) {
    const inconnus = e.ids.filter(id => !estUuid(id) || !plantations.some(p => p.id === id))
    if (inconnus.length) throw new ErreurOutil(`Plantations absentes de la saison ${de.name} : ${inconnus.join(', ')}. Rien n’a été déplacé.`)
    ids = Array.from(new Set(e.ids))
  } else if (e.selon_annee_de_recolte) {
    ids = plantationsAReclasser(plantations.map(p => ({
      id: p.id, culture_name: p.culture_name, season_id: p.season_id, season_year: p.season_year, date_recolte: p.date_recolte,
    })), ferme.saisonsFerme).filter(r => r.annee_cible === vers.year).map(r => r.planting_id)
    if (ids.length === 0) return `Aucune plantation de ${de.name} n’a sa première récolte en ${vers.year} : rien à rattacher.`
  } else {
    throw new ErreurOutil('Précisez les identifiants (ids) ou selon_annee_de_recolte = true.')
  }
  const choisies = plantations.filter(p => ids.includes(p.id))
  const n = okValeur<number>(await ctx.db.rpc('reclasser_plantations', { p_from: de.id, p_to: vers.id, p_ids: ids }), 'rattachement des plantations')
  return [
    `${pluriel(Number(n ?? 0), 'plantation')} rattachée${Number(n) > 1 ? 's' : ''} : ${de.name} → ${vers.name} (tâches du plan déplacées avec elles).`,
    '',
    ...choisies.map(p => `- ${p.culture_name} (${p.garden_name} / ${p.planche_name}), 1re récolte ${dateFR(p.date_recolte)} : saison ${de.name} → ${vers.name} [id ${p.id}]`),
  ].join('\n')
}
