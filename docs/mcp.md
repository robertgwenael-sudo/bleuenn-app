# Serveur MCP de Bleuenn

Le serveur MCP permet de lire et de corriger le plan de culture et les données de la
ferme depuis Claude (connecteur personnalisé sur claude.ai, Claude Desktop, mobile, ou
Claude Code), **au nom de la personne connectée et avec exactement ses droits dans
l'appli** : toutes les requêtes passent par la RLS de Supabase, jamais par la clé
`service_role`.

> État : code prêt et testé en local (mode démo). **Rien n'est vérifié en production** :
> cela ne pourra l'être qu'après déploiement et après les réglages ci-dessous.

## URL du connecteur

    https://bleuenn-app.vercel.app/api/mcp

Transport Streamable HTTP, sans état (`mcp-handler` 2.6 + SDK MCP v2 `@modelcontextprotocol/server` 2.6,
spécification 2026-07-28 et repli automatique pour les clients de 2025).

## Comment l'authentification fonctionne

Le serveur d'autorisation OAuth 2.1 est **Supabase Auth lui-même** (fonction « OAuth 2.1
Server », en bêta, gratuite, tous plans).

1. Claude appelle `/api/mcp` sans jeton → réponse **401** avec
   `WWW-Authenticate: Bearer resource_metadata="https://bleuenn-app.vercel.app/.well-known/oauth-protected-resource/api/mcp"`.
2. Ce document (RFC 9728) donne `resource = https://bleuenn-app.vercel.app/api/mcp` et
   `authorization_servers = ["https://<ref>.supabase.co/auth/v1"]`.
3. Claude lit la configuration OAuth de Supabase, s'enregistre (enregistrement dynamique
   de client, ou client préenregistré) et ouvre `…/auth/v1/oauth/authorize` (code + PKCE S256).
4. Supabase redirige vers **`https://bleuenn-app.vercel.app/oauth/consent?authorization_id=…`** :
   connexion à Bleuenn si besoin, puis « Autoriser » / « Refuser ».
5. Supabase délivre un jeton d'accès Supabase **de l'utilisatrice** (JWT, rôle `authenticated`,
   revendication `client_id`) et un jeton de rafraîchissement (rotation).
6. À chaque appel, le serveur vérifie le jeton (`supabase.auth.getClaims`), refuse la clé anon
   et les comptes anonymes, puis crée un client Supabase avec la **clé publique** et l'en-tête
   `Authorization: Bearer <jeton de l'utilisatrice>` : PostgREST applique sa RLS.

Code : `src/lib/mcp/auth.ts` (vérification, client), `src/lib/mcp/route.ts` (routes),
`src/app/oauth/consent/` (écran de consentement).

## Réglages à faire par le propriétaire

### 1. Supabase (tableau de bord du projet BLEUEN)

1. **Appliquer d'abord les migrations 013 à 016** (voir README) : plusieurs outils utilisent
   leurs colonnes et fonctions (`cycle`, `debut_floraison`, `achat_plant`, `arrachee_le`,
   `reclasser_plantations`). Sans elles, ces outils renvoient l'erreur Supabase (colonne ou
   fonction inconnue) ; les lectures de base fonctionnent.
2. **Authentication → OAuth Server** :
   - activer le serveur OAuth 2.1 ;
   - **Authorization Path** : `/oauth/consent` ;
   - **Allow Dynamic Client Registration** : activé (nécessaire pour Claude Code et pour
     claude.ai sans identifiant de client ; voir la variante 1 bis).
3. **Authentication → URL Configuration** : vérifier que **Site URL** vaut
   `https://bleuenn-app.vercel.app` (l'écran de consentement est Site URL + Authorization Path).
4. **JWT Signing Keys** (Project Settings → JWT Keys), recommandé : passer à des clés
   asymétriques (ES256/RS256). Le serveur vérifie alors les jetons localement (JWKS) ; avec
   l'ancien secret HS256 il interroge Supabase Auth à chaque appel (plus lent, mais correct).
   Les jetons d'identité OpenID (portée `openid`) **exigent** des clés asymétriques. Lire la
   documentation Supabase sur la rotation avant de changer : ne pas révoquer l'ancien secret
   tant que la clé anon historique est utilisée par l'appli.
5. Contrôle : `https://<ref>.supabase.co/.well-known/oauth-authorization-server/auth/v1` doit
   renvoyer un JSON avec `authorization_endpoint`, `token_endpoint`, `registration_endpoint`
   et `code_challenge_methods_supported: ["S256"]`.

**1 bis. Variante sans enregistrement dynamique (claude.ai seulement)** : Authentication →
OAuth Apps → créer un client **public** nommé « Claude » avec l'URL de retour
`https://claude.ai/api/mcp/auth_callback` (ajouter aussi `https://claude.com/api/mcp/auth_callback`,
qu'Anthropic annonce pour plus tard), puis saisir son identifiant dans les réglages avancés du
connecteur sur claude.ai. L'enregistrement dynamique peut alors rester fermé, mais Claude Code
ne pourra pas se connecter.

### 2. Vercel (projet bleuenn-app)

Variables d'environnement (noms seulement, valeurs dans le tableau de bord Vercel) :

| Variable | Obligatoire | Rôle |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | oui (déjà là) | URL du projet ; l'émetteur OAuth en est déduit (`…/auth/v1`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | oui (déjà là) | clé publique, utilisée avec le jeton de l'utilisatrice |
| `MCP_ORIGINE_PUBLIQUE` | non | origine publique fixe (`https://bleuenn-app.vercel.app`) si les en-têtes `X-Forwarded-*` ne suffisent pas ; elle fixe `resource` et l'URL des métadonnées |
| `MCP_AUTH_ISSUER` | non | émetteur OAuth si le projet Supabase passe sous un domaine personnalisé (l'émetteur reste `https://<ref>.supabase.co/auth/v1`) |

**Aucune clé `service_role` ni secret à ajouter.** Si la protection des déploiements Vercel
(Deployment Protection) couvre le domaine de production, Claude ne pourra pas joindre
`/api/mcp` : elle doit rester désactivée sur `bleuenn-app.vercel.app`.

Après déploiement, contrôles rapides :

    curl -si -X POST https://bleuenn-app.vercel.app/api/mcp -H 'content-type: application/json' \
      -H 'accept: application/json, text/event-stream' \
      -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | grep -i '^HTTP\|www-authenticate'
    # attendu : HTTP 401 et www-authenticate: Bearer … resource_metadata="…/.well-known/oauth-protected-resource/api/mcp"

    curl -s https://bleuenn-app.vercel.app/.well-known/oauth-protected-resource/api/mcp
    # attendu : resource = https://bleuenn-app.vercel.app/api/mcp, authorization_servers = [https://<ref>.supabase.co/auth/v1]

## Ajouter le connecteur

**claude.ai (et Claude Desktop, mobile)** : Paramètres → Connecteurs → *Ajouter un
connecteur personnalisé* → nom « Bleuenn », URL `https://bleuenn-app.vercel.app/api/mcp`
(identifiant de client OAuth dans les réglages avancés seulement pour la variante 1 bis) →
*Se connecter* : la page de consentement de Bleuenn s'ouvre, se connecter avec son compte
Bleuenn, puis *Autoriser*. Sur un plan Team ou Enterprise, c'est un propriétaire de
l'organisation qui ajoute le connecteur ; chaque personne se connecte ensuite avec son propre
compte Bleuenn.

**Claude Code** :

    claude mcp add --transport http bleuenn https://bleuenn-app.vercel.app/api/mcp

puis `/mcp` dans Claude Code → *Authenticate* : le navigateur ouvre la même page de consentement.
Claude Code utilise une URL de retour locale (`http://localhost:<port>/callback`, port variable) :
voir les limites.

**Retirer l'accès** : se déconnecter du connecteur dans Claude ne révoque pas l'autorisation
côté Supabase. Pour la révoquer : Authentication → OAuth Apps (supprimer le client), ou
`supabase.auth.oauth.revokeGrant` (pas encore d'écran dans l'appli).

## Outils (v1)

Lecture (aucune écriture) :

| Outil | Ce qu'il fait |
|---|---|
| `lister_saisons` | saisons de la ferme (années civiles), saison active, plantations, objectif de CA, date du jour à Paris |
| `lire_plan` | plantations d'une saison (filtres jardin, planche, culture) : dates, surfaces, saison, estimations, totaux, CA prévu, identifiants |
| `lire_catalogue` | fiches du catalogue (cycle, jours, espacement, rangs, rendement, prix, floraison, délai), modifiable ou non |
| `disponibilite_surfaces` | m² libres / occupés / % par planche et par semaine ISO, total par jardin, dépassements — même calcul que la grille de l'écran Jardins (`occupationParSemaine`) |
| `controle_coherence` | conflits de surface, dates incomplètes, plantations sans floraison, vivaces sans début de floraison au catalogue, rattachement à la mauvaise année, CA prévu par saison face à l'objectif |
| `lire_ventes` | ventes par période, canal, client : CA HT, tiges, synthèses par canal et client, détail |

Écriture (RLS, résumé avant / après relu en base) :

| Outil | Ce qu'il fait |
|---|---|
| `creer_plantation` | nouvelle plantation ; saison proposée selon l'année de 1re récolte ; alerte de conflit de surface (jamais un refus, comme l'appli) |
| `modifier_plantation` | date de semis, surface, culture, planche, plant acheté, saison (par `reclasser_plantations`), notes |
| `dupliquer_plantation` | copie avec semis décalé de N jours, planche / surface / saison modifiables |
| `arracher_vivace` | date d'arrachage d'une vivace ou bisannuelle (`null` annule) |
| `supprimer_plantation` | suppression (tâches comprises) ; refusée s'il y a des récoltes saisies sauf confirmation explicite |
| `modifier_culture_catalog` | jours cellule / champ / récolte, espacement, rangs, rendement, prix (euros → centimes), cycle, début de floraison, délai ; mêmes contrôles que l'écran Catalogue |
| `rattacher_plantations_saison` | fonction SQL atomique `reclasser_plantations` (liste d'identifiants ou « selon l'année de récolte ») |

Pas de facturation, de suppression de vente ni d'écriture commerciale en v1.

Règles communes : entrées validées par zod ; erreurs Supabase rendues telles quelles
(message, code, détail, indice) ; une écriture filtrée par la RLS (0 ligne touchée) est une
erreur, jamais un succès silencieux ; montants calculés en centimes et formatés
(`formatEuros`) ; valeur manquante = « non calculable », jamais 0 ; date du jour à Paris.

## Limites connues

- **Non vérifié en production** : découverte, enregistrement, consentement et jetons ne se
  testent qu'une fois l'appli déployée et Supabase réglé. En local, seul le mode démo
  (sans OAuth) est testé de bout en bout.
- **Le jeton n'est pas lié au serveur MCP.** Le jeton OAuth de Supabase a l'audience
  `authenticated`, pas l'URL du connecteur (pas d'indicateur de ressource) : c'est un jeton
  de session de l'utilisatrice, utilisable aussi directement sur l'API Supabase avec la clé
  publique. La frontière reste la RLS, comme pour l'appli. Pour restreindre un client OAuth,
  il faudrait des policies sur `auth.jwt() ->> 'client_id'` (non fait en v1).
- **Portées** : Supabase ne gère que `openid`, `email`, `profile`, `phone` ; aucune portée
  « lecture seule ». Les annotations MCP (`readOnlyHint`, `destructiveHint`) guident Claude
  mais ne sont pas une sécurité.
- **Claude Code** : Supabase doit accepter l'URL de retour locale quel que soit le port
  (`http://localhost:<port>/callback`, `http://127.0.0.1:<port>/callback`). Non vérifié ; si
  l'enregistrement ou l'autorisation échoue, utiliser claude.ai, ou un client préenregistré.
- **Bêta Supabase** : le serveur OAuth 2.1 de Supabase est en bêta (réglages et API
  susceptibles de changer).
- **Catalogue système** : les cultures du catalogue système (`user_id` nul) ne sont pas
  modifiables (RLS) ; l'outil le dit. L'écran Catalogue, lui, affiche « mis à jour » alors que
  la base n'a rien modifié (voir le rapport de cette branche).
- Le serveur est sans état : pas d'échantillonnage ni de notifications ; chaque appel relit
  la base.

## Plan B écarté : jetons d'accès personnels

Si le serveur OAuth de Supabase n'était pas utilisable, l'alternative serait une table
`mcp_tokens` (jetons hachés, créés par l'utilisatrice dans l'appli) envoyés par Claude en
en-tête fixe (connecteur à « en-têtes de requête »). Le problème : PostgREST n'applique la
RLS d'une utilisatrice qu'avec **un JWT signé pour elle**. Sans `service_role`, les options
sont toutes mauvaises :

1. signer soi-même un JWT d'utilisatrice → il faut le secret JWT du projet dans Vercel,
   aussi puissant que `service_role` ;
2. fonctions `security definer` qui prennent le jeton personnel et refont les contrôles
   d'appartenance → seconde RLS à maintenir en double, toute erreur ouvre les données ;
3. stocker un jeton de rafraîchissement Supabase par utilisatrice → rotation à chaque usage,
   secret de longue durée côté serveur.

Le plan A fonctionnant (documentation Supabase « MCP Authentication »), ce plan B n'est pas
implémenté et aucune migration 017 n'a été écrite.

## Développement et tests

    NEXT_PUBLIC_DEMO=1 npm run dev           # /api/mcp sans OAuth, données de démo en mémoire
    npx @modelcontextprotocol/inspector      # transport Streamable HTTP, URL http://localhost:3000/api/mcp
    npx vitest run src/lib/mcp               # outils sur le faux client, erreurs, authentification
    E2E_PORT=3291 npx playwright test e2e/mcp.spec.ts --project=bureau   # client SDK MCP → Next en démo

## Sources

- Supabase, *Model Context Protocol (MCP) Authentication* : https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication
- Supabase, *Getting Started with OAuth 2.1 Server* : https://supabase.com/docs/guides/auth/oauth-server/getting-started
- Supabase, *OAuth 2.1 Flows* (structure du jeton, `client_id`, validation) : https://supabase.com/docs/guides/auth/oauth-server/oauth-flows
- Supabase, *Deploy MCP servers* (RFC 9728, hors Edge Functions) : https://supabase.com/docs/guides/ai-tools/byo-mcp
- Anthropic, *Authentication for connectors* (401, `resource`, URL de retour, DCR/CIMD) : https://claude.com/docs/connectors/building/authentication
- Vercel, `mcp-handler` 2.6 (README du paquet, `withMcpAuth`, `protectedResourceHandler`) : https://github.com/vercel/mcp-handler
