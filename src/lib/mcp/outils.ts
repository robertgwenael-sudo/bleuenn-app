// ============================================================
// Catalogue des outils MCP de Bleuenn : noms, descriptions, entrées (zod)
// ============================================================
// Les entrées sont validées par zod avant tout accès à la base. Chaque
// outil renvoie du texte ; une erreur (validation métier, refus RLS,
// erreur Supabase) est rendue telle quelle avec `isError: true`.
// ============================================================

import { z } from 'zod'
import { SALE_CHANNELS } from '../domain'
import type { ContexteOutil } from './donnees'
import {
  arracherVivace, creerPlantation, dupliquerPlantation, modifierCultureCatalogue, modifierPlantation,
  rattacherPlantationsSaison, supprimerPlantation,
} from './ecriture'
import { ErreurOutil } from './erreurs'
import { controleCoherence, disponibiliteSurfaces, lireCatalogue, lirePlan, lireVentes, listerSaisons } from './lecture'

const date = (desc: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date au format AAAA-MM-JJ').describe(desc)
const saison = z.union([z.string().min(1), z.number().int()])
  .describe('Saison : son année (2027), son nom ou son identifiant. Par défaut : la saison active.')
const idPlantation = z.string().uuid('Identifiant de plantation (uuid) attendu').describe('Identifiant de la plantation (donné par lire_plan).')
const surface = z.number().positive().max(100_000).describe('Surface en m² (décimale possible).')

/** Annotations MCP (indications pour le client, sans valeur de sécurité). */
interface Annotations { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean }

export interface DefinitionOutil<S extends z.ZodObject = z.ZodObject> {
  nom: string
  titre: string
  description: string
  entree: S
  annotations: Annotations
  executer: (ctx: ContexteOutil, entree: z.infer<S>) => Promise<string>
}

function outil<S extends z.ZodObject>(d: DefinitionOutil<S>): DefinitionOutil<z.ZodObject> {
  return d as unknown as DefinitionOutil<z.ZodObject>
}

const LECTURE: Annotations = { readOnlyHint: true, openWorldHint: false }
const ECRITURE: Annotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }

export const OUTILS: DefinitionOutil[] = [
  // ─── Lecture ───────────────────────────────────────────────
  outil({
    nom: 'lister_saisons',
    titre: 'Lister les saisons',
    description: 'Liste les saisons de la ferme (années civiles), la saison active, le nombre de plantations et l’objectif de CA de chacune. À appeler en premier pour situer la ferme et la date du jour (Paris).',
    entree: z.object({}),
    annotations: LECTURE,
    executer: ctx => listerSaisons(ctx),
  }),
  outil({
    nom: 'lire_plan',
    titre: 'Lire le plan de culture',
    description: 'Plantations d’une saison avec leurs dates (semis, plantation, 1re récolte, fin), surfaces, saison et estimations (plants, tiges, revenu), plus les totaux et le CA prévu. Filtres facultatifs par jardin, planche ou culture (recherche sans casse ni accents). Donne les identifiants à passer aux outils d’écriture.',
    entree: z.object({
      saison: saison.optional(),
      jardin: z.string().min(1).optional().describe('Filtre sur le nom du jardin.'),
      planche: z.string().min(1).optional().describe('Filtre sur la planche (« PL 3 » ou « Jardin A / PL 3 »).'),
      culture: z.string().min(1).optional().describe('Filtre sur le nom de la culture.'),
    }),
    annotations: LECTURE,
    executer: (ctx, e) => lirePlan(ctx, e),
  }),
  outil({
    nom: 'lire_catalogue',
    titre: 'Lire le catalogue des cultures',
    description: 'Fiches du catalogue : cycle (annuelle, bisannuelle, vivace), jours en cellule / au champ / de récolte, espacement, rangs, rendement, prix à la tige, début de floraison et délai avant 1re floraison, et si la fiche est modifiable.',
    entree: z.object({
      recherche: z.string().min(1).optional().describe('Partie du nom de la culture.'),
      cycle: z.enum(['annuelle', 'bisannuelle', 'vivace']).optional(),
    }),
    annotations: LECTURE,
    executer: (ctx, e) => lireCatalogue(ctx, e),
  }),
  outil({
    nom: 'disponibilite_surfaces',
    titre: 'Disponibilité des surfaces',
    description: 'm² libres (ou occupés, ou % occupé) par planche et par semaine ISO sur une période, au plus chargé de chaque semaine, avec le total par jardin et les dépassements : même calcul que la grille de l’écran Jardins (toutes saisons confondues, vivaces comprises). Par défaut : l’année civile de la saison active, semaines identiques regroupées en plages.',
    entree: z.object({
      annee: z.number().int().min(2000).max(2100).optional().describe('Année civile (ignorée si debut et fin sont donnés).'),
      debut: date('Début de la période (AAAA-MM-JJ).').optional(),
      fin: date('Fin de la période (AAAA-MM-JJ), deux ans au plus après le début.').optional(),
      jardin: z.string().min(1).optional(),
      planche: z.string().min(1).optional(),
      indicateur: z.enum(['libres', 'occupes', 'taux']).optional().describe('libres (défaut), occupes ou taux.'),
      detail: z.enum(['plages', 'semaines']).optional().describe('plages (défaut) ou semaines : une valeur par semaine.'),
    }),
    annotations: LECTURE,
    executer: (ctx, e) => disponibiliteSurfaces(ctx, e),
  }),
  outil({
    nom: 'controle_coherence',
    titre: 'Contrôle de cohérence du plan',
    description: 'Vérifie le plan : conflits de surface sur l’année, plantations aux dates incomplètes, plantations sans floraison, vivaces et bisannuelles sans début de floraison au catalogue, plantations rattachées à une autre année que celle de leur 1re récolte, CA prévu par saison face à l’objectif. Ne modifie rien.',
    entree: z.object({
      saison: saison.optional(),
      annee: z.number().int().min(2000).max(2100).optional().describe('Année des conflits de surface (par défaut celle de la saison).'),
    }),
    annotations: LECTURE,
    executer: (ctx, e) => controleCoherence(ctx, e),
  }),
  outil({
    nom: 'lire_ventes',
    titre: 'Lire les ventes',
    description: `Ventes de la ferme sur une période (par défaut l’année de la saison active), filtrables par canal (${SALE_CHANNELS.join(', ')}) et par client : CA HT, tiges, synthèse par canal et par client, détail des ventes.`,
    entree: z.object({
      saison: saison.optional(),
      debut: date('Début (AAAA-MM-JJ).').optional(),
      fin: date('Fin (AAAA-MM-JJ).').optional(),
      canal: z.enum(SALE_CHANNELS).optional(),
      client: z.string().min(1).optional().describe('Partie du nom du client.'),
      limite: z.number().int().min(1).max(500).optional().describe('Nombre de ventes détaillées (50 par défaut).'),
    }),
    annotations: LECTURE,
    executer: (ctx, e) => lireVentes(ctx, e),
  }),

  // ─── Écriture ──────────────────────────────────────────────
  outil({
    nom: 'creer_plantation',
    titre: 'Créer une plantation',
    description: 'Ajoute une plantation sur une planche. Les dates de plantation, récolte et fin sont calculées par la base. Sans saison précisée, elle est rattachée à la saison de l’année de sa 1re récolte (règle de la ferme). Signale les conflits de surface sans les refuser, comme l’appli.',
    entree: z.object({
      planche: z.string().min(1).describe('« Jardin / Planche », ou identifiant de planche.'),
      culture: z.string().min(1).describe('Nom ou identifiant de la culture du catalogue.'),
      date_semis: date('Date de semis ; pour un plant acheté, date de plantation.'),
      surface_m2: surface,
      achat_plant: z.boolean().optional().describe('Plant acheté : pas de passage en cellule.'),
      saison: saison.optional(),
      notes: z.string().max(2000).optional(),
    }),
    annotations: ECRITURE,
    executer: (ctx, e) => creerPlantation(ctx, e),
  }),
  outil({
    nom: 'modifier_plantation',
    titre: 'Modifier une plantation',
    description: 'Modifie une plantation : date de semis, surface, culture, planche, plant acheté, saison, notes. Répond avec l’état avant et après (dates recalculées) et les conflits de surface éventuels. Le changement de saison passe par la fonction de rattachement (réservée au propriétaire de la ferme).',
    entree: z.object({
      id: idPlantation,
      date_semis: date('Nouvelle date de semis.').optional(),
      surface_m2: surface.optional(),
      culture: z.string().min(1).optional().describe('Nouvelle culture (nom ou identifiant).'),
      planche: z.string().min(1).optional().describe('Nouvelle planche (« Jardin / Planche »).'),
      achat_plant: z.boolean().optional(),
      saison: saison.optional(),
      notes: z.string().max(2000).nullable().optional(),
    }),
    annotations: { ...ECRITURE, idempotentHint: true },
    executer: (ctx, e) => modifierPlantation(ctx, e),
  }),
  outil({
    nom: 'dupliquer_plantation',
    titre: 'Dupliquer une plantation',
    description: 'Crée une copie d’une plantation (mêmes culture, planche, surface et réglages), semis décalé d’un nombre de jours (négatif possible), planche, surface ou saison modifiables. Saison par défaut : celle de l’année de 1re récolte de la copie.',
    entree: z.object({
      id: idPlantation,
      decalage_jours: z.number().int().min(-3650).max(3650).describe('Décalage de la date de semis, en jours.'),
      planche: z.string().min(1).optional(),
      surface_m2: surface.optional(),
      saison: saison.optional(),
    }),
    annotations: ECRITURE,
    executer: (ctx, e) => dupliquerPlantation(ctx, e),
  }),
  outil({
    nom: 'arracher_vivace',
    titre: 'Arracher une vivace',
    description: 'Enregistre l’arrachage d’une vivace ou bisannuelle (dernier jour en place) : la planche est libre dès le lendemain. date = null annule l’arrachage.',
    entree: z.object({
      id: idPlantation,
      date: date('Dernier jour en place (AAAA-MM-JJ), ou null pour annuler.').nullable(),
    }),
    annotations: { ...ECRITURE, idempotentHint: true },
    executer: (ctx, e) => arracherVivace(ctx, e),
  }),
  outil({
    nom: 'supprimer_plantation',
    titre: 'Supprimer une plantation',
    description: 'Supprime une plantation, avec ses tâches. Si des récoltes y sont saisies, refuse tant que supprimer_aussi_les_recoltes n’est pas à true. À n’utiliser qu’après accord explicite de l’utilisatrice.',
    entree: z.object({
      id: idPlantation,
      supprimer_aussi_les_recoltes: z.boolean().optional().describe('Confirme la suppression des récoltes saisies sur cette plantation.'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    executer: (ctx, e) => supprimerPlantation(ctx, e),
  }),
  outil({
    nom: 'modifier_culture_catalog',
    titre: 'Modifier une culture du catalogue',
    description: 'Modifie une fiche du catalogue de l’équipe : jours en cellule / au champ / de récolte, espacement, rangs, rendement, prix à la tige (en euros, « 0,45 »), cycle, début de floraison (jj/mm), délai avant 1re floraison. Mêmes contrôles que l’écran Catalogue ; les plantations de cette culture sont recalculées par la base.',
    entree: z.object({
      culture: z.string().min(1).describe('Nom ou identifiant de la culture.'),
      jours_cellule: z.number().int().min(0).max(365).optional(),
      jours_champ: z.number().int().min(0).max(3650).optional(),
      jours_recolte: z.number().int().min(0).max(365).optional(),
      espacement_cm: z.number().positive().max(1000).optional(),
      rangs_par_planche: z.number().int().positive().max(100).optional(),
      rendement_plant: z.number().min(0).max(10_000).optional().describe('Tiges par plant.'),
      prix_tige_euros: z.union([z.string().min(1), z.number().min(0)]).optional().describe('Prix à la tige en euros, « 0,45 » ou 0.45.'),
      cycle: z.enum(['annuelle', 'bisannuelle', 'vivace']).optional(),
      debut_floraison: z.string().regex(/^\d{2}\/\d{2}$/, 'Format jj/mm').nullable().optional(),
      delai_premiere_floraison_jours: z.number().int().min(0).max(3650).nullable().optional(),
    }),
    annotations: { ...ECRITURE, idempotentHint: true },
    executer: (ctx, e) => modifierCultureCatalogue(ctx, e),
  }),
  outil({
    nom: 'rattacher_plantations_saison',
    titre: 'Rattacher des plantations à une autre saison',
    description: 'Déplace des plantations d’une saison à une autre (fonction atomique reclasser_plantations : tout ou rien, tâches du plan comprises, réservée au propriétaire de la ferme). Soit une liste d’identifiants, soit selon_annee_de_recolte = true pour prendre toutes celles de la saison source dont la 1re récolte tombe l’année de la saison cible.',
    entree: z.object({
      de: saison.describe('Saison source (année, nom ou identifiant).'),
      vers: saison.describe('Saison cible (année, nom ou identifiant).'),
      ids: z.array(z.string().uuid()).max(500).optional(),
      selon_annee_de_recolte: z.boolean().optional(),
    }),
    annotations: ECRITURE,
    executer: (ctx, e) => rattacherPlantationsSaison(ctx, e),
  }),
]

export const INSTRUCTIONS = [
  'Serveur MCP de Bleuenn, application de gestion d’une ferme florale (fleurs coupées).',
  'Toutes les lectures et écritures s’exécutent au nom de la personne connectée, avec les mêmes droits que dans l’appli (RLS Supabase).',
  'Règles : la saison est une année civile ; une plantation est rattachée à la saison de l’année de sa première récolte ;',
  'l’occupation des planches se lit par dates, toutes saisons confondues ; les dates de plantation, récolte et fin sont calculées par la base ;',
  'les montants sont en euros calculés au centime ; une valeur manquante est « non calculable », jamais 0.',
  'Commencer par lister_saisons, puis lire_plan pour obtenir les identifiants. Avant une écriture, résumer le changement à l’utilisatrice ;',
  'ne jamais supprimer sans son accord explicite. Pas de facturation ni de suppression de vente par ce serveur.',
].join(' ')

/** Texte d'erreur d'un outil : message métier ou Supabase tel quel. */
export function messageErreur(e: unknown): string {
  if (e instanceof ErreurOutil) return e.message
  if (e instanceof Error) return `Erreur inattendue : ${e.message}`
  return `Erreur inattendue : ${String(e)}`
}

/** Exécute un outil : validation zod, puis appel ; renvoie un résultat MCP. */
export async function executerOutil(def: DefinitionOutil, ctx: ContexteOutil, brut: unknown): Promise<{ content: { type: 'text'; text: string }[]; isError?: boolean }> {
  const v = def.entree.safeParse(brut ?? {})
  if (!v.success) {
    const details = v.error.issues.map(i => `${i.path.join('.') || 'entrée'} : ${i.message}`).join(' ; ')
    return { content: [{ type: 'text', text: `Entrée invalide pour ${def.nom} : ${details}` }], isError: true }
  }
  try {
    return { content: [{ type: 'text', text: await def.executer(ctx, v.data) }] }
  } catch (e) {
    if (!(e instanceof ErreurOutil)) console.error(`[mcp] ${def.nom} :`, e)
    return { content: [{ type: 'text', text: messageErreur(e) }], isError: true }
  }
}
