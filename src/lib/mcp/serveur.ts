// ============================================================
// Serveur MCP de Bleuenn : enregistrement des outils et gestionnaire HTTP
// ============================================================
// Transport Streamable HTTP sans état (mcp-handler 2, SDK MCP v2) : un
// serveur neuf par requête, rien n'est gardé entre deux appels.
// ============================================================

import type { AuthInfo, McpServer } from '@modelcontextprotocol/server'
import { createMcpHandler, withMcpAuth } from 'mcp-handler'
import type { ContexteOutil } from './donnees'
import { INSTRUCTIONS, OUTILS, executerOutil } from './outils'

/** Fabrique le contexte (client Supabase de l'utilisateur) à partir du jeton vérifié. */
export type FabriqueContexte = (auth: AuthInfo | undefined) => Promise<ContexteOutil>

/** Vérifie le jeton porteur ; `undefined` = pas de jeton valable (réponse 401). */
export type VerificateurJeton = (req: Request, jeton?: string) => Promise<AuthInfo | undefined>

export const CHEMIN_MCP = '/api/mcp'
/** Métadonnées RFC 9728, chemin avec insertion du chemin de la ressource. */
export const CHEMIN_METADONNEES = `/.well-known/oauth-protected-resource${CHEMIN_MCP}`

export function enregistrerOutils(server: McpServer, fabrique: FabriqueContexte): void {
  for (const def of OUTILS) {
    server.registerTool(
      def.nom,
      { title: def.titre, description: def.description, inputSchema: def.entree, annotations: { title: def.titre, ...def.annotations } },
      async (args, ctx) => executerOutil(def, await fabrique(ctx.http?.authInfo), args),
    )
  }
}

/**
 * Gestionnaire HTTP du point `/api/mcp`. Avec un vérificateur : jeton
 * obligatoire, 401 + `WWW-Authenticate: Bearer resource_metadata=…` sinon
 * (découverte OAuth des clients MCP). Sans vérificateur : mode démo seulement.
 */
export function gestionnaireMcp(fabrique: FabriqueContexte, verificateur?: VerificateurJeton, origine?: string): (req: Request) => Promise<Response> {
  const handler = createMcpHandler(server => enregistrerOutils(server, fabrique), {
    serverInfo: { name: 'bleuenn', version: '1.0.0' },
    instructions: INSTRUCTIONS,
  })
  if (!verificateur) return handler
  return withMcpAuth(handler, verificateur, { required: true, resourceMetadataPath: CHEMIN_METADONNEES, resourceUrl: origine })
}
