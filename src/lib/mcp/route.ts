// ============================================================
// Gestionnaires des routes Next.js du serveur MCP
// ============================================================
//   /api/mcp                                       point MCP (Streamable HTTP)
//   /.well-known/oauth-protected-resource/api/mcp  métadonnées RFC 9728
//   /.well-known/oauth-protected-resource          idem (repli des clients)
//
// Mode démo (NEXT_PUBLIC_DEMO=1) : faux client en mémoire, sans OAuth ;
// chargé à la demande pour rester hors du paquet de production.
// ============================================================

import { generateProtectedResourceMetadata, getPublicOrigin, metadataCorsOptionsRequestHandler } from 'mcp-handler'
import { contexteSupabase, emetteurOAuth, originePublique, urlRessource, verifierJetonSupabase } from './auth'
import { gestionnaireMcp } from './serveur'

let gestionnaire: ((req: Request) => Promise<Response>) | null = null

/** Point `/api/mcp` : jeton Supabase obligatoire, sauf en mode démo. */
export function routeMcp(req: Request): Promise<Response> {
  if (!gestionnaire) {
    if (process.env.NEXT_PUBLIC_DEMO === '1') {
      // Chargé à la demande : la condition est connue au build, le code de démo reste hors production
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { fabriqueDemo } = require('./demo') as typeof import('./demo')
      gestionnaire = gestionnaireMcp(fabriqueDemo())
    } else {
      gestionnaire = gestionnaireMcp(contexteSupabase, (_req, jeton) => verifierJetonSupabase(jeton), originePublique())
    }
  }
  return gestionnaire(req)
}

/**
 * Métadonnées de ressource protégée (RFC 9728) : `resource` est l'URL
 * exacte du connecteur, `authorization_servers` l'émetteur Supabase Auth.
 */
export function routeMetadonnees(req: Request): Response {
  const origine = originePublique() ?? getPublicOrigin(req)
  // Mode démo sans projet Supabase : pas d'OAuth, émetteur fictif (documentaire)
  const demoSansSupabase = process.env.NEXT_PUBLIC_DEMO === '1' && !process.env.NEXT_PUBLIC_SUPABASE_URL
  const corps = generateProtectedResourceMetadata({
    authServerUrls: [demoSansSupabase ? 'https://demo.invalid/auth/v1' : emetteurOAuth()],
    resourceUrl: urlRessource(origine),
    additionalMetadata: { resource_name: 'Bleuenn', bearer_methods_supported: ['header'] },
  })
  return new Response(JSON.stringify(corps), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'max-age=300',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': '*',
    },
  })
}

export const routeMetadonneesOptions = metadataCorsOptionsRequestHandler()
