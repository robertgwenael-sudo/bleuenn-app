'use client'
// Fin de marché (017) : saisie en une fois de l'encaissé TTC par moyen de
// paiement, de la part « compositions » (TVA) et du fond de caisse, puis
// historique modifiable et totaux du mois. Mobile d'abord : grosses zones
// de saisie, clavier numérique, calculs en direct.
// Onglet « Espèces » (018) : où est l'argent liquide, dépôts en banque,
// apports et sorties de caisse. Le fond au départ proposé tient compte des
// mouvements faits depuis la dernière fin de marché.
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, Banknote, Download, Pencil, RefreshCw, Store, Trash2, Wallet } from 'lucide-react'
import {
  analyserSaisie, eurosEnCentimes, fondPropose, formatEuros, formatSaisie, formatTaux, LIBELLES_MODE, lireMontantSaisi, lireSession,
  MODES_PAIEMENT, payloadFinDeMarche, saisieDepuisSession, sensEcart, totauxParMois,
  type Centimes, type ModePaiement, type SaisieFinDeMarche, type SaleChannel, type SessionComplete,
} from '@/lib/domain'
import { exportJournalDeCaisse, genererCsv, nomFichierExport } from '@/lib/domain/exports'
import {
  Badge, Button, Card, CardContent, CardHeader, EmptyState, Field, Input, PageHeader, Select, Skeleton, Tabs, Textarea, useConfirm,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { dejaAfficheeCaisse, useCaisse, type CtxCaisse } from '@/hooks/useCaisse'
import { aujourdhuiParis, CANAUX, jourLivraison } from '@/components/commercial/commun'
import { telechargerTexte } from '@/components/exports/telecharger'
import { Montant } from '@/components/caisse/Montant'
import { Especes } from '@/components/caisse/Especes'

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const libelleMois = (m: string) => `${MOIS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`
const finDeMois = (m: string) => {
  const a = Number(m.slice(0, 4)), n = Number(m.slice(5, 7))
  const j = [31, (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][n - 1]
  return `${m}-${String(j).padStart(2, '0')}`
}

const vide = (date: string): SaisieFinDeMarche => ({
  date, channel: 'Marché', lieu: '', especes: '', wero: '', cheque: '', autre: '', libelleAutre: '', compositions: '',
  fond_debut: '', especes_comptees: '', fond_fin: '', notes: '',
})

type Champs = Omit<SaisieFinDeMarche, 'fond_debut' | 'fond_fin'>

function BadgeEcart({ ecart }: { ecart: Centimes | null }) {
  if (ecart === null) return <Badge tone="neutral">Non comptée</Badge>
  const s = sensEcart(ecart)
  if (s === 'juste') return <Badge tone="green">Caisse juste</Badge>
  return <Badge tone={s === 'manque' ? 'red' : 'amber'}>{s === 'manque' ? 'Manque' : 'Excédent'} {formatEuros(Math.abs(ecart))}</Badge>
}

export default function Caisse({ ctx, onNav }: { ctx: CtxCaisse; onNav?: (id: string) => void }) {
  const cx = useCaisse(ctx)
  const confirm = useConfirm()
  const today = aujourdhuiParis()
  const formRef = useRef<HTMLDivElement>(null)

  const [enEdition, setEnEdition] = useState<string | null>(null)
  const [champs, setChamps] = useState<Champs>(() => vide(today))
  // null : valeur proposée (fond reporté) ; texte : saisie explicite
  const [fondDebut, setFondDebut] = useState<string | null>(null)
  const [fondFin, setFondFin] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const [loading, setLoading] = useState(false)
  const [mois, setMois] = useState<string>(today.slice(0, 7))

  const maj = (p: Partial<Champs>) => setChamps(c => ({ ...c, ...p }))

  const [onglet, setOnglet] = useState<'fin' | 'especes'>('fin')
  // 018 : fond laissé à la dernière fin de marché + apports − sorties faits depuis
  const propose = useMemo(() => {
    try { return fondPropose(cx.sessions, cx.mouvements, champs.lieu, champs.date || today, enEdition) }
    catch (e) { console.error('[caisse] fond proposé', e); return null }
  }, [cx.sessions, cx.mouvements, champs.lieu, champs.date, today, enEdition])
  const reporte = propose?.base ?? null
  const fondDebutEffectif = fondDebut ?? (propose && propose.montant >= 0 ? formatSaisie(propose.montant) : '')
  // Fin de marché modifiée dont le retrait est déjà déposé : comptage et fond laissé figés (018)
  const depotDeSession = useMemo(() => new Map(cx.couvertures.map(c => [c.session_id, cx.depots.find(d => d.id === c.depot_id)?.date ?? ''])), [cx.couvertures, cx.depots])
  const deposeeLe = enEdition ? depotDeSession.get(enEdition) ?? null : null
  const comptees = lireMontantSaisi(champs.especes_comptees)
  const fondFinPropose = (() => {
    if (comptees === null || comptees === 'invalide') return ''
    const d = lireMontantSaisi(fondDebutEffectif)
    return typeof d === 'number' ? formatSaisie(Math.min(d, comptees)) : ''
  })()
  const fondFinEffectif = fondFin ?? fondFinPropose
  const saisie: SaisieFinDeMarche = { ...champs, fond_debut: fondDebutEffectif, fond_fin: fondFinEffectif }
  const a = analyserSaisie(saisie, cx.tauxCaisse, cx.assujettie)
  // Erreurs affichées après un essai d'enregistrement ; montant illisible et compositions en direct
  const err = (k: keyof SaisieFinDeMarche | 'total') =>
    tried || k === 'compositions' || a.erreurs[k] === 'Montant illisible' ? a.erreurs[k] : undefined

  // « Ventes en espèces non notées » : déduites du comptage
  const fondD = lireMontantSaisi(fondDebutEffectif)
  const deductible = !champs.especes.trim() && typeof comptees === 'number' && typeof fondD === 'number' && comptees > fondD

  const reinitialiser = () => {
    setEnEdition(null); setChamps(vide(today)); setFondDebut(null); setFondFin(null); setTried(false)
  }

  const modifier = (s: SessionComplete) => {
    const v = saisieDepuisSession(s, cx.tauxCaisse.compositions?.taux_pb ?? null)
    const { fond_debut, fond_fin, ...reste } = v
    setEnEdition(s.id); setChamps(reste); setFondDebut(fond_debut); setFondFin(fond_fin); setTried(false)
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const enregistrer = async (e?: React.FormEvent) => {
    e?.preventDefault()
    setTried(true)
    if (!a.valide || !cx.farmId) return
    setLoading(true)
    try {
      const p = payloadFinDeMarche(saisie, a, {
        farm_id: cx.farmId, season_id: ctx.activeSeason?.id ?? null, id: enEdition, taux: cx.tauxCaisse, assujettie: cx.assujettie,
      })
      await cx.enregistrer(p)
      toast.success(enEdition ? 'Fin de marché modifiée' : 'Fin de marché enregistrée', {
        description: `${champs.lieu.trim()} · ${formatEuros(a.total_ttc)} TTC${a.bilan.ecart !== null && a.bilan.ecart !== 0 ? ` · ${a.bilan.ecart < 0 ? 'manque' : 'excédent'} de ${formatEuros(Math.abs(a.bilan.ecart))}` : ''}`,
      })
      setMois(champs.date.slice(0, 7))
      reinitialiser()
    } catch (err) {
      if (!dejaAfficheeCaisse(err)) {
        console.error('[caisse] enregistrement', err)
        toast.error('Enregistrement impossible', { description: err instanceof Error ? err.message : String(err) })
      }
    } finally {
      setLoading(false)
    }
  }

  const supprimer = async (s: SessionComplete) => {
    const l = lireSession(s)
    const ok = await confirm({
      title: 'Supprimer cette fin de marché ?',
      description: `${s.lieu}, ${jourLivraison(s.date, today, false)} : ${formatEuros(l.total_ttc)} TTC. La vente correspondante est supprimée aussi.`,
      confirmLabel: 'Supprimer',
      destructive: true,
    })
    if (!ok) return
    try {
      await cx.supprimer(s.id)
      if (enEdition === s.id) reinitialiser()
      toast.success('Fin de marché supprimée')
    } catch (err) {
      if (!dejaAfficheeCaisse(err)) toast.error('Suppression impossible', { description: err instanceof Error ? err.message : String(err) })
    }
  }

  // ─── Historique et totaux ─────────────────────────────────
  const lues = useMemo(() => {
    const out: { s: SessionComplete; l: ReturnType<typeof lireSession> | null; erreur: string | null }[] = []
    for (const s of cx.sessions) {
      try { out.push({ s, l: lireSession(s), erreur: null }) }
      catch (e) { out.push({ s, l: null, erreur: e instanceof Error ? e.message : String(e) }) }
    }
    return out
  }, [cx.sessions])
  const totauxMois = useMemo(() => {
    try { return totauxParMois(cx.sessions) } catch { return [] }
  }, [cx.sessions])
  const moisDispo = useMemo(() => Array.from(new Set([today.slice(0, 7), ...totauxMois.map(t => t.mois)])).sort().reverse(), [totauxMois, today])
  const tMois = totauxMois.find(t => t.mois === mois) ?? null
  const duMois = lues.filter(x => x.s.date.startsWith(mois))

  const exporterMois = () => {
    try {
      const t = exportJournalDeCaisse(duMois.map(x => x.s))
      telechargerTexte(nomFichierExport('journal-de-caisse', `${mois}-01`, finDeMois(mois)), genererCsv(t))
    } catch (e) {
      console.error('[caisse] export', e)
      toast.error('Export impossible', { description: e instanceof Error ? e.message : String(e) })
    }
  }

  const tc = cx.tauxCaisse.compositions
  const titreForm = enEdition ? `Modifier la fin de marché du ${jourLivraison(champs.date, today, false)}` : 'Nouvelle fin de marché'

  return (
    <div>
      <PageHeader title="Fin de marché" description="Ce qui a été encaissé, par moyen de paiement, et le fond de caisse"
        actions={onNav && <Button variant="secondary" onClick={() => onNav('ventes')}><Store className="h-4 w-4" aria-hidden />Ventes détaillées</Button>} />

      {cx.erreur && (
        <Card className="mb-6">
          <EmptyState compact icon={<AlertTriangle className="h-6 w-6" aria-hidden />} title="Lecture des fins de marché impossible"
            description={cx.erreur}
            action={<Button variant="secondary" onClick={() => void cx.reload()}><RefreshCw className="h-4 w-4" aria-hidden />Réessayer</Button>} />
        </Card>
      )}

      <Tabs label="Caisse" className="mb-6" value={onglet} onChange={setOnglet} options={[
        { value: 'fin', label: 'Fin de marché', icon: <Wallet className="h-4 w-4" aria-hidden /> },
        { value: 'especes', label: 'Espèces', icon: <Banknote className="h-4 w-4" aria-hidden /> },
      ]} />

      {onglet === 'especes' ? <div role="tabpanel" aria-label="Espèces"><Especes cx={cx} today={today} /></div> : (
      <div role="tabpanel" aria-label="Fin de marché" className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,460px)_minmax(0,1fr)] xl:items-start">
        <Card ref={formRef} className="scroll-mt-24">
          <CardHeader title={titreForm} icon={<Wallet className="h-4 w-4" />} />
          <CardContent>
            <form onSubmit={enregistrer} className="space-y-5" aria-label={titreForm}>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Date" error={err('date')}>
                  <Input className="h-12" type="date" value={champs.date} onChange={e => maj({ date: e.target.value })} />
                </Field>
                <Field label="Canal">
                  <Select className="h-12" value={champs.channel} onChange={e => maj({ channel: e.target.value as SaleChannel })}>
                    {CANAUX.map(c => <option key={c} value={c}>{c}</option>)}
                  </Select>
                </Field>
              </div>
              <Field label="Lieu" error={err('lieu')} hint={cx.lieux.length ? 'Choisissez un lieu déjà utilisé ou tapez-en un nouveau' : undefined}>
                <Input className="h-12 text-base" list="lieux-caisse" placeholder="Marché de Merville" value={champs.lieu}
                  onChange={e => maj({ lieu: e.target.value })} autoComplete="off" />
              </Field>
              <datalist id="lieux-caisse">{cx.lieux.map(l => <option key={l} value={l} />)}</datalist>

              <fieldset className="space-y-3">
                <legend className="mb-2 text-sm font-semibold text-fg">Encaissé TTC</legend>
                <div className="grid grid-cols-2 gap-3">
                  {MODES_PAIEMENT.map((m: ModePaiement) => (
                    <Montant key={m} id={`caisse-${m}`} label={LIBELLES_MODE[m]} value={champs[m]} onChange={v => maj({ [m]: v } as Partial<Champs>)} error={err(m)} />
                  ))}
                </div>
                {(champs.autre.trim() || champs.libelleAutre) && (
                  <Field label="Libellé de « Autre »" hint="Facultatif : carte, bon cadeau…" error={err('libelleAutre')}>
                    <Input className="h-11" value={champs.libelleAutre} maxLength={80} onChange={e => maj({ libelleAutre: e.target.value })} />
                  </Field>
                )}
                <div className="flex items-baseline justify-between rounded-xl bg-primary-soft px-4 py-3" aria-live="polite">
                  <span className="text-sm font-medium text-fg">Total TTC</span>
                  <span className="num text-2xl font-semibold text-fg" data-testid="total-ttc">{formatEuros(a.total_ttc)}</span>
                </div>
                {err('total') && <p className="text-xs font-medium text-danger">{err('total')}</p>}
              </fieldset>

              {cx.assujettie && (
                <fieldset className="space-y-3">
                  <legend className="mb-2 text-sm font-semibold text-fg">TVA</legend>
                  <Montant id="caisse-compositions" label={`Dont compositions et bouquets${tc ? ` (${formatTaux(tc.taux_pb)})` : ''}`} value={champs.compositions}
                    onChange={v => maj({ compositions: v })} error={err('compositions')}
                    hint={cx.tauxCaisse.defaut ? `Le reste est en « ${cx.tauxCaisse.defaut.libelle} » (${formatTaux(cx.tauxCaisse.defaut.taux_pb)})` : undefined} />
                  {a.totaux ? (
                    <dl className="num space-y-1 rounded-xl border border-border px-4 py-3 text-sm" aria-label="HT et TVA">
                      {a.totaux.ventilation.map(v => (
                        <div key={v.taux_pb} className="flex justify-between gap-3 text-fg-muted">
                          <dt>{v.libelle || 'TVA'} {formatTaux(v.taux_pb)} : TVA</dt><dd>{formatEuros(v.tva)}</dd>
                        </div>
                      ))}
                      <div className="flex justify-between gap-3"><dt className="text-fg-muted">Total TVA</dt><dd className="font-semibold">{formatEuros(a.totaux.total_tva)}</dd></div>
                      <div className="flex justify-between gap-3"><dt className="text-fg-muted">Total HT</dt><dd className="font-semibold">{formatEuros(a.totaux.total_ht)}</dd></div>
                    </dl>
                  ) : (
                    <p className="rounded-xl bg-danger-soft px-4 py-3 text-xs text-danger">HT et TVA non calculables : {a.erreurs.compositions ?? a.erreurs.total}</p>
                  )}
                </fieldset>
              )}

              <fieldset className="space-y-3">
                <legend className="mb-2 text-sm font-semibold text-fg">Fond de caisse</legend>
                <div className="grid grid-cols-2 gap-3">
                  <Montant id="caisse-fond-debut" label="Fond au départ" value={fondDebutEffectif} onChange={setFondDebut} error={err('fond_debut')}
                    hint={fondDebut === null && reporte && !propose?.mouvements.length ? `Laissé le ${jourLivraison(reporte.date, today, false)}${reporte.autreLieu ? ` (${reporte.lieu})` : ''}` : undefined} />
                  <Montant id="caisse-comptees" label="Espèces comptées à la fin" value={champs.especes_comptees} disabled={!!deposeeLe}
                    onChange={v => maj({ especes_comptees: v })} error={err('especes_comptees')} hint="Fond compris" />
                </div>
                {fondDebut === null && propose && (propose.mouvements.length > 0 || propose.nonComptees > 0 || propose.montant < 0) && (
                  <div className="rounded-xl bg-surface-2 px-4 py-3 text-xs text-fg-muted" data-testid="rappel-fond">
                    <p>
                      <span className="font-semibold text-fg">Fond au départ proposé : {formatEuros(propose.montant)}</span>
                      {', dont '}
                      {[
                        ...(propose.base ? [`${formatEuros(propose.base.montant)} laissés le ${jourLivraison(propose.base.date, today, false)}${propose.base.autreLieu ? ` (${propose.base.lieu})` : ''}`] : []),
                        ...propose.mouvements.map(m => `${m.sens === 'apport' ? 'apport' : 'sortie'} du ${jourLivraison(m.date, today, false)} : ${m.sens === 'apport' ? '+' : '−'} ${formatEuros(eurosEnCentimes(m.montant))} (${m.libelle})`),
                      ].join(', ')}
                    </p>
                    {propose.nonComptees > 0 && <p className="mt-1 text-warning">Une fin de marché depuis n’a pas de fond laissé : vérifiez le fond.</p>}
                    {propose.montant < 0 && <p className="mt-1 text-danger">Plus de sorties que d’espèces en caisse : vérifiez les mouvements (onglet Espèces).</p>}
                  </div>
                )}
                {deposeeLe !== null && (
                  <p className="rounded-xl bg-surface-2 px-4 py-3 text-xs text-fg-muted">
                    Retrait déposé en banque le {jourLivraison(deposeeLe, today, false)} : espèces comptées et fond laissé ne se modifient plus.
                    Pour les corriger, retirez cette fin de marché du dépôt (onglet Espèces).
                  </p>
                )}
                {deductible && (
                  <Button variant="ghost" size="sm" className="text-primary"
                    onClick={() => maj({ especes: formatSaisie((comptees as number) - (fondD as number)) })}>
                    Ventes en espèces non notées : les déduire du comptage
                  </Button>
                )}
                <div className="space-y-1.5 rounded-xl border border-border px-4 py-3 text-sm" aria-live="polite">
                  <div className="num flex justify-between gap-3 text-fg-muted">
                    <span>Espèces attendues (fond + ventes en espèces)</span><span className="font-semibold text-fg">{formatEuros(a.bilan.attendues)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-fg-muted">Écart de caisse</span>
                    <span data-testid="ecart-caisse"><BadgeEcart ecart={a.bilan.ecart} /></span>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Montant id="caisse-fond-fin" label="Fond laissé pour la prochaine fois" value={fondFinEffectif} onChange={setFondFin} error={err('fond_fin')} disabled={!!deposeeLe} />
                  <div>
                    <p className="mb-1.5 text-xs font-medium text-fg-muted">Retiré (dépôt en banque)</p>
                    <p className="num flex h-12 items-center justify-end rounded-lg bg-surface-2 px-3 text-lg font-semibold" data-testid="retrait">
                      {a.bilan.retrait === null ? 'à compter' : formatEuros(a.bilan.retrait)}
                    </p>
                  </div>
                </div>
              </fieldset>

              <Field label="Notes" hint="Facultatif">
                <Textarea rows={2} value={champs.notes} onChange={e => maj({ notes: e.target.value })} />
              </Field>

              <div className="flex flex-col gap-2">
                <Button type="submit" size="lg" className="w-full" loading={loading} disabled={!cx.farmId}>
                  {enEdition ? 'Enregistrer les modifications' : 'Enregistrer la fin de marché'} · {formatEuros(a.total_ttc)}
                </Button>
                {enEdition && <Button variant="ghost" onClick={reinitialiser}>Annuler la modification</Button>}
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Totaux du mois" description="Pour le tableau de caisse"
              action={<Select aria-label="Mois" value={mois} onChange={e => setMois(e.target.value)} className="h-9 w-40 capitalize">
                {moisDispo.map(m => <option key={m} value={m}>{libelleMois(m)}</option>)}
              </Select>} />
            <CardContent>
              {cx.loading ? <Skeleton className="h-24 w-full" /> : !tMois ? (
                <p className="text-sm text-fg-muted">Aucune fin de marché en {libelleMois(mois)}.</p>
              ) : (
                <div data-testid="totaux-mois">
                  <dl className="num grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
                    {MODES_PAIEMENT.map(m => (
                      <div key={m}><dt className="text-xs text-fg-muted">{LIBELLES_MODE[m]}</dt><dd className="font-semibold">{formatEuros(tMois.parMode[m])}</dd></div>
                    ))}
                  </dl>
                  <dl className="num mt-4 grid grid-cols-2 gap-x-6 gap-y-2 border-t border-border pt-3 text-sm sm:grid-cols-4">
                    <div><dt className="text-xs text-fg-muted">Total TTC</dt><dd className="text-base font-semibold">{formatEuros(tMois.total_ttc)}</dd></div>
                    <div><dt className="text-xs text-fg-muted">HT</dt><dd className="font-semibold">{formatEuros(tMois.total_ht)}</dd></div>
                    <div><dt className="text-xs text-fg-muted">TVA</dt><dd className="font-semibold">{formatEuros(tMois.total_tva)}</dd></div>
                    <div><dt className="text-xs text-fg-muted">Retiré de la caisse</dt><dd className="font-semibold">{formatEuros(tMois.retrait)}</dd></div>
                  </dl>
                  <p className="mt-3 text-xs text-fg-muted">
                    {tMois.nb} {tMois.nb > 1 ? 'marchés' : 'marché'} · écarts cumulés <BadgeEcart ecart={tMois.ecart} />
                  </p>
                </div>
              )}
              <div className="mt-4 flex justify-end">
                <Button variant="secondary" size="sm" onClick={exporterMois} disabled={duMois.length === 0}>
                  <Download className="h-4 w-4" aria-hidden />Journal de caisse du mois (CSV)
                </Button>
              </div>
            </CardContent>
          </Card>

          <section aria-labelledby="historique-caisse">
            <h2 id="historique-caisse" className="mb-3 font-sans text-base font-semibold">
              Fins de marché de {libelleMois(mois)} <span className="num font-normal text-fg-subtle">· {duMois.length}</span>
            </h2>
            {cx.loading ? <Skeleton className="h-32 w-full" /> : duMois.length === 0 ? (
              <Card><EmptyState compact icon={<Banknote className="h-5 w-5" />} title="Aucune fin de marché ce mois-ci"
                description="Chaque fin de marché saisie apparaît ici, avec le détail par moyen de paiement et l’écart de caisse." /></Card>
            ) : (
              <ul className="space-y-2">
                {duMois.map(({ s, l, erreur }) => (
                  <li key={s.id} className={cn('rounded-xl border bg-surface p-3 shadow-xs', enEdition === s.id ? 'border-primary' : 'border-border')}
                    aria-label={`Fin de marché du ${jourLivraison(s.date, today, false)}, ${s.lieu}`}>
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-fg">{s.lieu}</p>
                        <p className="text-xs text-fg-subtle">{jourLivraison(s.date, today, false)}{s.channel !== 'Marché' ? ` · ${s.channel}` : ''}</p>
                      </div>
                      <div className="text-right">
                        <p className="num text-base font-semibold text-fg">{l ? formatEuros(l.total_ttc) : '?'}</p>
                        {l && <BadgeEcart ecart={l.bilan.ecart} />}
                      </div>
                    </div>
                    {erreur ? <p className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{erreur}</p> : l && (
                      <p className="num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted">
                        {MODES_PAIEMENT.filter(m => l.parMode[m] > 0).map(m => (
                          <span key={m}>{m === 'autre' && l.libelleAutre ? l.libelleAutre : LIBELLES_MODE[m]} {formatEuros(l.parMode[m])}</span>
                        ))}
                        {l.totaux.total_tva > 0 && <span>· HT {formatEuros(l.totaux.total_ht)}, TVA {formatEuros(l.totaux.total_tva)}</span>}
                        {l.bilan.retrait !== null && <span>· retiré {formatEuros(l.bilan.retrait)}{l.bilan.retrait > 0 ? (depotDeSession.has(s.id) ? `, déposé le ${jourLivraison(depotDeSession.get(s.id)!, today, false)}` : ', à déposer') : ''}</span>}
                      </p>
                    )}
                    {s.notes && <p className="mt-1 text-xs italic text-fg-muted">{s.notes}</p>}
                    <div className="mt-2 flex justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => modifier(s)} aria-label={`Modifier la fin de marché du ${jourLivraison(s.date, today, false)}`}>
                        <Pencil className="h-4 w-4" aria-hidden />Modifier
                      </Button>
                      <Button variant="danger-ghost" size="sm" onClick={() => supprimer(s)} aria-label={`Supprimer la fin de marché du ${jourLivraison(s.date, today, false)}`}>
                        <Trash2 className="h-4 w-4" aria-hidden />Supprimer
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
      )}
    </div>
  )
}
