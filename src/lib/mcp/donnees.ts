// ============================================================
// Lecture des données pour le serveur MCP
// ============================================================
// Mêmes requêtes que l'appli (useBleuenn) : client Supabase de
// l'UTILISATEUR (son jeton, donc sa RLS), jamais la clé service_role.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type { CultureCatalog, Garden, Planche, PlantingFull, Season } from '../types'
import { ErreurOutil, okListe, okUn } from './erreurs'
import { contient, nomSaison, normaliser } from './format'

/** Client Supabase portant le jeton de l'utilisateur (ou faux client de démo). */
export type Db = SupabaseClient

export interface ContexteOutil {
  db: Db
  /** `sub` du jeton : l'utilisateur au nom duquel tout s'exécute. */
  userId: string
  /** Date du jour à Paris, `YYYY-MM-DD` (le domaine la prend en paramètre). */
  aujourdhui: string
}

export interface Ferme {
  farmId: string
  nomFerme: string | null
  /** Toutes les saisons visibles par l'utilisateur. */
  saisons: Season[]
  /** Saisons de la ferme, par année. */
  saisonsFerme: Season[]
  /** Saison active de la ferme (ou la plus récente). */
  active: Season
}

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const estUuid = (s: string) => RE_UUID.test(s.trim())

/** Saisons de l'utilisateur : via `team_members` (saisons partagées comprises), repli sur les siennes. */
export async function chargerSaisons(ctx: ContexteOutil): Promise<Season[]> {
  const membres = okListe<{ season_id: string }>(
    await ctx.db.from('team_members').select('season_id').eq('user_id', ctx.userId), 'vos saisons')
  const ids = Array.from(new Set(membres.map(m => m.season_id)))
  if (ids.length > 0) {
    const r = okListe<Season>(await ctx.db.from('seasons').select('*').in('id', ids).order('year'), 'les saisons')
    if (r.length > 0) return r
  }
  return okListe<Season>(await ctx.db.from('seasons').select('*').eq('user_id', ctx.userId).order('year'), 'les saisons')
}

/**
 * Ferme de travail : celle de la saison demandée, sinon celle de la saison
 * active. Lève une erreur explicite si l'utilisateur n'a aucune saison.
 */
export async function chargerFerme(ctx: ContexteOutil, saisonDemandee?: string | number | null): Promise<Ferme & { saison: Season }> {
  const saisons = await chargerSaisons(ctx)
  if (saisons.length === 0) throw new ErreurOutil('Aucune saison visible pour ce compte : rien à lire. Créez une saison dans l’appli ou vérifiez que le compte est membre de la ferme.')
  const parDefaut = saisons.find(s => s.is_active) ?? saisons[saisons.length - 1]
  const saison = saisonDemandee !== undefined && saisonDemandee !== null && String(saisonDemandee).trim() !== ''
    ? resoudreSaison(saisons, saisonDemandee, parDefaut.farm_id)
    : parDefaut
  const farmId = saison.farm_id
  const saisonsFerme = saisons.filter(s => s.farm_id === farmId).sort((a, b) => a.year - b.year || a.name.localeCompare(b.name, 'fr'))
  const active = saisonsFerme.find(s => s.is_active) ?? saison
  const ferme = okUn<{ name: string | null }>(await ctx.db.from('farms').select('name').eq('id', farmId).maybeSingle(), 'la ferme')
  return { farmId, nomFerme: ferme?.name ?? null, saisons, saisonsFerme, active, saison }
}

/**
 * Saison désignée par son année (« 2027 »), son identifiant ou son nom.
 * Deux saisons de la même année : celle de la ferme `farmId` l'emporte,
 * sinon l'ambiguïté est signalée.
 */
export function resoudreSaison(saisons: Season[], valeur: string | number, farmId?: string | null): Season {
  const v = String(valeur).trim()
  let trouvees: Season[]
  if (/^\d{4}$/.test(v)) {
    trouvees = saisons.filter(s => s.year === Number(v))
    if (trouvees.length > 1 && farmId) {
      const deLaFerme = trouvees.filter(s => s.farm_id === farmId)
      if (deLaFerme.length > 0) trouvees = deLaFerme
    }
  } else if (estUuid(v)) {
    trouvees = saisons.filter(s => s.id === v)
  } else {
    trouvees = saisons.filter(s => normaliser(s.name) === normaliser(v))
  }
  if (trouvees.length === 1) return trouvees[0]
  const liste = saisons.map(nomSaison).join(', ') || 'aucune'
  if (trouvees.length === 0) throw new ErreurOutil(`Saison « ${v} » introuvable. Saisons visibles : ${liste}.`)
  throw new ErreurOutil(`Saison « ${v} » ambiguë (${trouvees.length} saisons). Précisez son identifiant. Saisons visibles : ${liste}.`)
}

/** Ordre naturel des planches (PL 2 avant PL 10), comme les écrans. */
const ordreNaturel = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' })

/** Jardins et planches de la ferme, triés comme à l'écran. */
export async function chargerJardins(ctx: ContexteOutil, farmId: string): Promise<Garden[]> {
  const jardins = okListe<Garden>(
    await ctx.db.from('gardens').select('*, planches(*)').eq('farm_id', farmId).order('sort_order'), 'les jardins')
  return jardins.map(g => ({
    ...g,
    planches: [...(g.planches || [])].sort((a, b) => ordreNaturel.compare(a.name, b.name)),
  }))
}

/** Toutes les plantations de la ferme, toutes saisons (vivaces sans floraison comprises). */
export async function chargerPlantationsFerme(ctx: ContexteOutil, farmId: string): Promise<PlantingFull[]> {
  return okListe<PlantingFull>(
    await ctx.db.from('plantings_full').select('*').eq('farm_id', farmId).order('date_semis'), 'les plantations de la ferme')
}

/** Une plantation (vue `plantings_full`) ; erreur explicite si absente ou hors de vos droits. */
export async function chargerPlantation(ctx: ContexteOutil, id: string): Promise<PlantingFull> {
  if (!estUuid(id)) throw new ErreurOutil(`Identifiant de plantation invalide : « ${id} ». Utilisez lire_plan pour obtenir les identifiants.`)
  const p = okUn<PlantingFull>(await ctx.db.from('plantings_full').select('*').eq('id', id).maybeSingle(), 'la plantation')
  if (!p) throw new ErreurOutil(`Plantation ${id} introuvable, ou vos droits (RLS) ne permettent pas de la lire.`)
  return p
}

/** Catalogue visible (système + équipe), trié par nom. */
export async function chargerCatalogue(ctx: ContexteOutil): Promise<CultureCatalog[]> {
  return okListe<CultureCatalog>(await ctx.db.from('culture_catalog').select('*').order('name'), 'le catalogue des cultures')
}

/**
 * Culture désignée par son identifiant ou son nom. Nom exact (sans casse ni
 * accents) d'abord, puis nom contenant la recherche s'il est unique.
 */
export function resoudreCulture(catalogue: CultureCatalog[], valeur: string): CultureCatalog {
  const v = valeur.trim()
  if (estUuid(v)) {
    const c = catalogue.find(x => x.id === v)
    if (!c) throw new ErreurOutil(`Culture ${v} introuvable dans le catalogue visible.`)
    return c
  }
  const exactes = catalogue.filter(c => normaliser(c.name) === normaliser(v))
  if (exactes.length === 1) return exactes[0]
  // Même nom en double (culture système et copie de l'équipe) : la copie de l'équipe l'emporte
  if (exactes.length > 1) {
    const equipe = exactes.filter(c => c.user_id)
    if (equipe.length === 1) return equipe[0]
    throw new ErreurOutil(`Culture « ${v} » ambiguë : ${exactes.map(c => `${c.name} [${c.id}]`).join(', ')}. Précisez l’identifiant.`)
  }
  const proches = catalogue.filter(c => contient(c.name, v))
  if (proches.length === 1) return proches[0]
  if (proches.length === 0) throw new ErreurOutil(`Culture « ${v} » introuvable dans le catalogue. Utilisez lire_catalogue pour voir les noms.`)
  throw new ErreurOutil(`Culture « ${v} » ambiguë : ${proches.slice(0, 12).map(c => c.name).join(', ')}${proches.length > 12 ? '…' : ''}. Précisez le nom exact.`)
}

export interface PlancheTrouvee {
  planche: Planche
  jardin: Garden
}

/**
 * Planche désignée par son identifiant, par « Jardin / Planche » ou par son
 * seul nom s'il est unique dans la ferme.
 */
export function resoudrePlanche(jardins: Garden[], valeur: string): PlancheTrouvee {
  const v = valeur.trim()
  const toutes: PlancheTrouvee[] = jardins.flatMap(j => (j.planches ?? []).map(planche => ({ planche, jardin: j })))
  if (estUuid(v)) {
    const t = toutes.find(x => x.planche.id === v)
    if (!t) throw new ErreurOutil(`Planche ${v} introuvable dans la ferme.`)
    return t
  }
  const [a, b] = v.includes('/') ? v.split('/').map(x => x.trim()) : [null, v]
  const trouvees = toutes.filter(x =>
    normaliser(x.planche.name) === normaliser(b ?? '') && (a === null || normaliser(x.jardin.name) === normaliser(a)))
  if (trouvees.length === 1) return trouvees[0]
  const liste = (xs: PlancheTrouvee[]) => xs.slice(0, 20).map(x => `${x.jardin.name} / ${x.planche.name}`).join(', ')
  if (trouvees.length === 0) {
    throw new ErreurOutil(`Planche « ${v} » introuvable. Écrivez « Jardin / Planche ». Planches : ${liste(toutes) || 'aucune'}${toutes.length > 20 ? '…' : ''}.`)
  }
  throw new ErreurOutil(`Planche « ${v} » ambiguë : ${liste(trouvees)}. Écrivez « Jardin / Planche ».`)
}
