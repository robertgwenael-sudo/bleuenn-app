// Mode démo du serveur MCP (NEXT_PUBLIC_DEMO=1) : faux client en mémoire,
// connecté avec le compte de démonstration, sans OAuth. Ce module n'est
// chargé que par la branche démo de route.ts.
import { createDemoClient } from '../demo/client'
import { aujourdhuiParisISO } from '../types'
import type { ContexteOutil, Db } from './donnees'
import type { FabriqueContexte } from './serveur'

let contexte: Promise<ContexteOutil> | null = null

export function fabriqueDemo(): FabriqueContexte {
  return () => (contexte ??= (async () => {
    const db = createDemoClient()
    await db.auth.signInWithPassword({ email: 'demo@bleuenn.exemple', password: 'demo' })
    const { data } = await db.auth.getUser()
    if (!data.user) throw new Error('Mode démo : connexion du compte de démonstration impossible')
    return { db: db as Db, userId: data.user.id, aujourdhui: aujourdhuiParisISO() }
  })())
}
