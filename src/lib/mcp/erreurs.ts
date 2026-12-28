// ============================================================
// Erreurs du serveur MCP : aucune erreur Supabase avalée
// ============================================================
// `const { data } = await …` rend `null` sur échec : l'outil répondrait
// « aucune plantation » là où la requête a été refusée. Toute réponse
// Supabase passe donc par `ok*`, qui lève une `ErreurOutil` portant le
// message, le code, le détail et l'indice de PostgREST tels quels.
// ============================================================

export interface ErreurSupabase {
  message: string
  code?: string | null
  details?: string | null
  hint?: string | null
}

export interface ReponseSupabase<T> {
  data: T | null
  error: ErreurSupabase | null
}

/** Erreur destinée à l'utilisateur : son message est rendu tel quel par l'outil. */
export class ErreurOutil extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ErreurOutil'
  }
}

/** Message complet d'une erreur Supabase : message, code, détail, indice. */
export function texteErreurSupabase(e: ErreurSupabase): string {
  const morceaux = [e.message || String(e)]
  if (e.code) morceaux.push(`code ${e.code}`)
  if (e.details) morceaux.push(`détail : ${e.details}`)
  if (e.hint) morceaux.push(`indice : ${e.hint}`)
  return morceaux.join(' · ')
}

function verifier<T>(res: ReponseSupabase<T>, quoi: string): void {
  if (res.error) throw new ErreurOutil(`Échec (${quoi}) : ${texteErreurSupabase(res.error)}`)
}

/** Liste : lève sur erreur ; `null` sans erreur (impossible pour PostgREST) devient une liste vide. */
export function okListe<T>(res: ReponseSupabase<T[]>, quoi: string): T[] {
  verifier(res, quoi)
  return res.data ?? []
}

/** Ligne unique facultative (`maybeSingle`) : `null` légitime, erreur non. */
export function okUn<T>(res: ReponseSupabase<T>, quoi: string): T | null {
  verifier(res, quoi)
  return res.data
}

/** Valeur obligatoire (RPC, `single`) : lève sur erreur. */
export function okValeur<T>(res: ReponseSupabase<T>, quoi: string): T {
  verifier(res, quoi)
  return res.data as T
}

/**
 * Écriture filtrée par la RLS : un UPDATE ou un DELETE refusé ne renvoie
 * pas d'erreur, il touche simplement 0 ligne. On exige donc `.select()` et
 * on vérifie le nombre de lignes touchées.
 */
export function okEcriture<T>(res: ReponseSupabase<T[]>, quoi: string, attendu = 1): T[] {
  const lignes = okListe(res, quoi)
  if (lignes.length !== attendu) {
    throw new ErreurOutil(
      `Échec (${quoi}) : ${lignes.length} ligne${lignes.length > 1 ? 's' : ''} modifiée${lignes.length > 1 ? 's' : ''} au lieu de ${attendu}. ` +
      'La ligne n’existe pas ou vos droits (RLS) ne permettent pas cette modification.',
    )
  }
  return lignes
}
