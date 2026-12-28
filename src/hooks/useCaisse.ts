'use client'
// Fins de marché (017) : sessions de caisse de la ferme, leurs encaissements
// et leur ventilation TVA, taux et régime de TVA de la ferme, lieux déjà
// utilisés. Écritures par les fonctions SQL enregistrer_fin_de_marche et
// supprimer_fin_de_marche (atomiques : la vente suit).
// Espèces (018) : dépôts en banque, retraits couverts, mouvements de caisse,
// et liens de rapprochement des dépôts (lecture seule, pour l'affichage).
// Écritures par enregistrer_depot, supprimer_depot, enregistrer_mouvement_caisse,
// supprimer_mouvement_caisse.
// Aucune erreur avalée : toast, console.error, puis l'erreur est relancée.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase'
import {
  lieuxConnus, type CaisseTva, type Encaissement, type SessionCaisse, type SessionComplete, type TauxCaisse, type VatRate,
} from '@/lib/domain'
import type { DepotEspeces, DepotRetrait, MouvementCaisse } from '@/lib/domain/especes'

type Res<T> = { data: T | null; error: { message: string; code?: string } | null }

class ErreurAffichee extends Error {}
export const dejaAfficheeCaisse = (e: unknown) => e instanceof ErreurAffichee

function ok<T>(r: Res<T>, contexte: string): T {
  if (r.error) {
    console.error(`[caisse] ${contexte}`, r.error)
    toast.error(`Échec : ${contexte}`, { description: r.error.message })
    throw new ErreurAffichee(r.error.message)
  }
  return r.data as T
}

const PAGE = 1000

export interface CtxCaisse {
  activeSeason: { id: string; farm_id?: string | null } | null
  sales?: unknown[]
  reload: () => unknown
  refreshSeason?: () => Promise<unknown>
}

export function useCaisse(ctx: CtxCaisse) {
  const supabase = useMemo(() => createClient(), [])
  const farmId = ctx.activeSeason?.farm_id ?? null
  const [sessions, setSessions] = useState<SessionComplete[]>([])
  const [taux, setTaux] = useState<VatRate[]>([])
  const [assujettie, setAssujettie] = useState(false)
  const [lieuxVentes, setLieuxVentes] = useState<{ lieu: string | null; date: string }[]>([])
  const [depots, setDepots] = useState<DepotEspeces[]>([])
  const [couvertures, setCouvertures] = useState<DepotRetrait[]>([])
  const [mouvements, setMouvements] = useState<MouvementCaisse[]>([])
  /** Dépôt → date du mouvement bancaire rapproché (lien actif). */
  const [depotsRapproches, setDepotsRapproches] = useState<Map<string, string>>(new Map())
  const [loading, setLoading] = useState(true)
  const [erreur, setErreur] = useState<string | null>(null)

  const refresh = useRef(ctx.refreshSeason)
  const reloadCtx = useRef(ctx.reload)
  useEffect(() => { refresh.current = ctx.refreshSeason; reloadCtx.current = ctx.reload })
  const perime = useRef(false)
  // Ventes du contexte (tableau de bord, Ventes) : rafraîchies tout de suite si possible, sinon au départ de l'écran
  useEffect(() => () => { if (perime.current) reloadCtx.current() }, [])
  const marquerPerime = () => {
    if (refresh.current) { void refresh.current(); return }
    perime.current = true
  }

  const load = useCallback(async () => {
    if (!farmId) return
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const toutLire = async <T,>(fabrique: () => any, contexte: string): Promise<T[]> => {
        const out: T[] = []
        for (let debut = 0; ; debut += PAGE) {
          const rows = ok<T[]>(await fabrique().range(debut, debut + PAGE - 1) as Res<T[]>, contexte) ?? []
          out.push(...rows)
          if (rows.length < PAGE) return out
        }
      }
      const [s, e, t, r, b, v, de, dr, mc, bm] = await Promise.all([
        toutLire<SessionCaisse>(() => supabase.from('sessions_caisse').select('*').eq('farm_id', farmId).order('date', { ascending: false }).order('created_at', { ascending: false }).order('id'), 'lecture des fins de marché'),
        toutLire<Encaissement>(() => supabase.from('encaissements').select('*').eq('farm_id', farmId).order('id'), 'lecture des encaissements'),
        toutLire<CaisseTva>(() => supabase.from('caisse_tva').select('*').eq('farm_id', farmId).order('id'), 'lecture de la ventilation TVA'),
        supabase.from('farm_vat_rates').select('*').eq('farm_id', farmId).order('ordre'),
        supabase.from('farm_billing').select('assujettie_tva').eq('farm_id', farmId).maybeSingle(),
        // Lieux des ventes au marché déjà saisies (avant la fin de marché), pour la liste de choix
        supabase.from('sales').select('client, date').eq('channel', 'Marché').order('date', { ascending: false }).limit(500),
        // 018 : espèces
        toutLire<DepotEspeces>(() => supabase.from('depots_especes').select('*').eq('farm_id', farmId).order('date', { ascending: false }).order('id'), 'lecture des dépôts d’espèces'),
        toutLire<DepotRetrait>(() => supabase.from('depot_retraits').select('*').eq('farm_id', farmId).order('session_id'), 'lecture des retraits déposés'),
        toutLire<MouvementCaisse>(() => supabase.from('mouvements_caisse').select('*').eq('farm_id', farmId).order('date', { ascending: false }).order('id'), 'lecture des mouvements de caisse'),
        toutLire<{ depot_id: string | null; transaction_id: string; annule_le: string | null }>(() => supabase.from('bank_matches').select('depot_id, transaction_id, annule_le').eq('farm_id', farmId).eq('kind', 'depot').order('id'), 'lecture des rapprochements de dépôts'),
      ])
      setDepots(de)
      setCouvertures(dr)
      setMouvements(mc)
      const actifs = bm.filter(l => l.depot_id && !l.annule_le)
      let datesTx = new Map<string, string>()
      if (actifs.length) {
        const tx = ok<{ id: string; date: string }[]>(await supabase.from('bank_transactions').select('id, date').in('id', actifs.map(l => l.transaction_id)) as Res<{ id: string; date: string }[]>, 'lecture des versements rapprochés') ?? []
        datesTx = new Map(tx.map(x => [x.id, x.date]))
      }
      setDepotsRapproches(new Map(actifs.map(l => [l.depot_id as string, datesTx.get(l.transaction_id) ?? ''])))
      setTaux(ok<VatRate[]>(r as Res<VatRate[]>, 'lecture des taux de TVA') ?? [])
      setAssujettie(!!ok<{ assujettie_tva: boolean } | null>(b as Res<{ assujettie_tva: boolean }>, 'lecture du régime de TVA')?.assujettie_tva)
      const ventes = ok<{ client: string | null; date: string }[]>(v as Res<{ client: string | null; date: string }[]>, 'lecture des lieux de vente') ?? []
      setLieuxVentes(ventes.map(x => ({ lieu: x.client, date: x.date })))
      const parSession = <X extends { session_id: string }>(rows: X[]) => {
        const m = new Map<string, X[]>()
        for (const x of rows) m.set(x.session_id, [...(m.get(x.session_id) ?? []), x])
        return m
      }
      const pe = parSession(e)
      const pt = parSession(t)
      setSessions(s.map(x => ({ ...x, encaissements: pe.get(x.id) ?? [], tva: pt.get(x.id) ?? [] })))
      setErreur(null)
    } catch (err) {
      if (!(err instanceof ErreurAffichee)) {
        console.error('[caisse] chargement', err)
        toast.error('Chargement des fins de marché impossible', { description: err instanceof Error ? err.message : String(err) })
      }
      setErreur(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [supabase, farmId])

  useEffect(() => { void load() }, [load])

  /** Catégories utilisées par l'écran : « non travaillée » par défaut, « travaillée » pour les compositions. */
  const tauxCaisse: TauxCaisse = useMemo(() => {
    const actif = (c: string) => taux.filter(t => t.actif && t.categorie === c).sort((a, b) => a.ordre - b.ordre)[0]
    const nt = actif('non_travaillee')
    const tr = actif('travaillee')
    return {
      defaut: nt ? { id: nt.id, taux_pb: nt.taux_pb, libelle: nt.libelle } : null,
      compositions: tr ? { id: tr.id, taux_pb: tr.taux_pb, libelle: tr.libelle } : null,
    }
  }, [taux])

  const lieux = useMemo(() => lieuxConnus([
    ...sessions.map(s => ({ lieu: s.lieu, date: s.date })),
    ...lieuxVentes,
  ]), [sessions, lieuxVentes])

  const enregistrer = async (p: Record<string, unknown>): Promise<string> => {
    const id = ok<string>(await supabase.rpc('enregistrer_fin_de_marche', { p }) as Res<string>, 'enregistrement de la fin de marché')
    marquerPerime()
    await load()
    return id
  }

  const supprimer = async (id: string): Promise<void> => {
    ok(await supabase.rpc('supprimer_fin_de_marche', { p_id: id }) as Res<null>, 'suppression de la fin de marché')
    marquerPerime()
    await load()
  }

  const appel = async <T,>(fn: string, args: Record<string, unknown>, contexte: string): Promise<T> => {
    const r = ok<T>(await supabase.rpc(fn, args) as Res<T>, contexte)
    await load()
    return r
  }
  const enregistrerDepot = (p: Record<string, unknown>) => appel<string>('enregistrer_depot', { p }, 'enregistrement du dépôt')
  const supprimerDepot = (id: string) => appel<null>('supprimer_depot', { p_id: id }, 'suppression du dépôt')
  const enregistrerMouvement = (p: Record<string, unknown>) => appel<string>('enregistrer_mouvement_caisse', { p }, 'enregistrement du mouvement de caisse')
  const supprimerMouvement = (id: string) => appel<null>('supprimer_mouvement_caisse', { p_id: id }, 'suppression du mouvement de caisse')

  return {
    farmId, sessions, taux, tauxCaisse, assujettie, lieux, loading: loading && !!farmId, erreur, reload: load, enregistrer, supprimer,
    depots, couvertures, mouvements, depotsRapproches, enregistrerDepot, supprimerDepot, enregistrerMouvement, supprimerMouvement,
  }
}
