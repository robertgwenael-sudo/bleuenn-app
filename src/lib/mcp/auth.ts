// ============================================================
// Authentification du serveur MCP : Supabase Auth, serveur OAuth 2.1
// ============================================================
// Le serveur d'autorisation est Supabase Auth lui-même (fonction « OAuth
// 2.1 Server », bêta). Claude obtient un jeton d'accès Supabase AU NOM DE
// L'UTILISATEUR (code + PKCE, consentement sur /oauth/consent) ; le MCP le
// vérifie, puis l'envoie tel quel à PostgREST : toutes les requêtes passent
// par la RLS, exactement comme l'appli. Aucune clé service_role ici.
// ============================================================

import { createClient } from '@supabase/supabase-js'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { aujourdhuiParisISO } from '../types'
import type { ContexteOutil, Db } from './donnees'
import { CHEMIN_MCP } from './serveur'

function sansSlashFinal(u: string): string {
  return u.replace(/\/+$/, '')
}

/** URL du projet Supabase et clé publique (anon / publishable) : les mêmes que l'appli. */
export function configSupabase(env: NodeJS.ProcessEnv = process.env): { url: string; cle: string } {
  const url = env.NEXT_PUBLIC_SUPABASE_URL
  const cle = env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !cle) throw new Error('NEXT_PUBLIC_SUPABASE_URL et NEXT_PUBLIC_SUPABASE_ANON_KEY doivent être définies')
  return { url: sansSlashFinal(url), cle }
}

/**
 * Émetteur (issuer) du serveur d'autorisation : `https://<ref>.supabase.co/auth/v1`.
 * `MCP_AUTH_ISSUER` le remplace (domaine personnalisé : l'émetteur reste celui du projet).
 */
export function emetteurOAuth(env: NodeJS.ProcessEnv = process.env): string {
  return sansSlashFinal(env.MCP_AUTH_ISSUER || `${configSupabase(env).url}/auth/v1`)
}

/**
 * Origine publique du serveur MCP (`https://bleuenn-app.vercel.app`).
 * `MCP_ORIGINE_PUBLIQUE` la fixe ; sinon elle est lue dans les en-têtes
 * `X-Forwarded-*` de la requête (Vercel les pose).
 */
export function originePublique(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.MCP_ORIGINE_PUBLIQUE ? sansSlashFinal(env.MCP_ORIGINE_PUBLIQUE) : undefined
}

/** Identifiant de la ressource protégée : l'URL exacte du connecteur (`…/api/mcp`). */
export function urlRessource(origine: string): string {
  return `${sansSlashFinal(origine)}${CHEMIN_MCP}`
}

/** Client Supabase qui porte le jeton de l'utilisateur : PostgREST applique SA RLS. */
export function clientUtilisateur(jeton: string, env: NodeJS.ProcessEnv = process.env): Db {
  const { url, cle } = configSupabase(env)
  return createClient(url, cle, {
    global: { headers: { Authorization: `Bearer ${jeton}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

interface Revendications {
  sub?: string
  role?: string
  aud?: string | string[]
  exp?: number
  email?: string
  client_id?: string
  scope?: string
  is_anonymous?: boolean
}

/**
 * Vérifie un jeton d'accès Supabase : signature et expiration par
 * `auth.getClaims` (JWKS du projet avec des clés asymétriques, appel au
 * serveur Auth avec l'ancien secret HS256), puis rôle `authenticated` et
 * utilisateur non anonyme. La clé anon (rôle `anon`) est donc refusée.
 */
export async function verifierJetonSupabase(jeton: string | undefined, env: NodeJS.ProcessEnv = process.env): Promise<AuthInfo | undefined> {
  if (!jeton) return undefined
  const { url, cle } = configSupabase(env)
  const sb = createClient(url, cle, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
  const { data, error } = await sb.auth.getClaims(jeton)
  if (error || !data) {
    console.warn('[mcp] jeton refusé :', error?.message ?? 'revendications absentes')
    return undefined
  }
  const c = data.claims as Revendications
  const audiences = Array.isArray(c.aud) ? c.aud : [c.aud]
  if (!c.sub || c.role !== 'authenticated' || !audiences.includes('authenticated') || c.is_anonymous) return undefined
  return {
    token: jeton,
    // client_id : présent sur les jetons émis par le serveur OAuth de Supabase
    clientId: c.client_id ?? 'session-supabase',
    scopes: c.scope ? c.scope.split(' ').filter(Boolean) : [],
    expiresAt: c.exp,
    extra: { userId: c.sub, email: c.email ?? null },
  }
}

/** Contexte d'un appel d'outil : client de l'utilisateur, son identifiant, date du jour à Paris. */
export async function contexteSupabase(auth: AuthInfo | undefined): Promise<ContexteOutil> {
  const userId = auth?.extra?.userId
  if (!auth?.token || typeof userId !== 'string') throw new Error('Appel MCP sans jeton vérifié')
  return { db: clientUtilisateur(auth.token), userId, aujourdhui: aujourdhuiParisISO() }
}
