// Métadonnées OAuth de la ressource protégée (RFC 9728), à la racine :
// repli des clients MCP qui ne lisent pas l'en-tête WWW-Authenticate.
import { routeMetadonnees, routeMetadonneesOptions } from '@/lib/mcp/route'

export const GET = routeMetadonnees
export const OPTIONS = routeMetadonneesOptions
