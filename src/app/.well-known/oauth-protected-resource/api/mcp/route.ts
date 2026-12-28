// Métadonnées OAuth de la ressource /api/mcp (RFC 9728, chemin inséré) :
// c'est l'URL annoncée dans le WWW-Authenticate des réponses 401.
import { routeMetadonnees, routeMetadonneesOptions } from '@/lib/mcp/route'

export const GET = routeMetadonnees
export const OPTIONS = routeMetadonneesOptions
