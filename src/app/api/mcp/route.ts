// Serveur MCP distant de Bleuenn (Streamable HTTP). Voir docs/mcp.md.
import { routeMcp } from '@/lib/mcp/route'

// Lecture des données et calculs d'occupation : laisser de la marge sur Vercel.
export const maxDuration = 60

export const GET = routeMcp
export const POST = routeMcp
export const DELETE = routeMcp
