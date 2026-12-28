'use client'
// Espèces (018) : où est l'argent liquide (caisse, retiré à déposer, déposé),
// dépôt en banque des retraits de fin de marché, apports et sorties de caisse,
// historique modifiable. Mobile d'abord : formulaires en boîte de dialogue,
// grosses zones de saisie, calculs en direct.
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, ArrowDownToLine, Banknote, Download, Landmark, Link2, Pencil, Plus, Trash2, Wallet } from 'lucide-react'
import {
  analyserDepot, analyserMouvement, eurosEnCentimes, formatEuros, formatSaisie, LIBELLES_SENS, lireDepots, lireMontantSaisi,
  ouSontLesEspeces, payloadDepot, payloadMouvement, retraitsADeposer, type Centimes, type LectureDepot, type MouvementCaisse,
  type SaisieDepot, type SaisieMouvement, type SensMouvement, type SessionComplete,
} from '@/lib/domain'
import { exportRegistreEspeces, genererCsv, nomFichierExport } from '@/lib/domain/exports'
import {
  Badge, Button, Card, CardContent, CardHeader, Dialog, EmptyState, Field, Input, Segmented, Skeleton, Stat, Textarea, useConfirm,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { dejaAfficheeCaisse, type useCaisse } from '@/hooks/useCaisse'
import { jourLivraison } from '@/components/commercial/commun'
import { telechargerTexte } from '@/components/exports/telecharger'
import { Montant } from './Montant'

type Cx = ReturnType<typeof useCaisse>

const jour = (d: string, today: string) => jourLivraison(d, today, false)

function BadgeEcartDepot({ ecart }: { ecart: Centimes }) {
  if (ecart === 0) return <Badge tone="green">Compte juste</Badge>
  return <Badge tone="amber">{ecart > 0 ? 'Déposé en plus' : 'Déposé en moins'} {formatEuros(Math.abs(ecart))}</Badge>
}

/** Appel protégé : l'erreur de la base est déjà affichée (toast) par le hook ; les autres le sont ici. */
async function essayer(f: () => Promise<unknown>, echec: string): Promise<boolean> {
  try { await f(); return true }
  catch (err) {
    if (!dejaAfficheeCaisse(err)) {
      console.error('[especes]', echec, err)
      toast.error(echec, { description: err instanceof Error ? err.message : String(err) })
    }
    return false
  }
}

export function Especes({ cx, today }: { cx: Cx; today: string }) {
  const confirm = useConfirm()
  const [depot, setDepot] = useState<{ id: string | null } | null>(null)
  const [mouvement, setMouvement] = useState<{ m: MouvementCaisse | null } | null>(null)

  const lecture = useMemo(() => {
    try {
      return {
        ou: ouSontLesEspeces({ sessions: cx.sessions, depots: cx.depots, couvertures: cx.couvertures, mouvements: cx.mouvements, date: today }),
        depots: lireDepots(cx.depots, cx.couvertures, cx.sessions),
        erreur: null,
      }
    } catch (e) {
      return { ou: null, depots: [], erreur: e instanceof Error ? e.message : String(e) }
    }
  }, [cx.sessions, cx.depots, cx.couvertures, cx.mouvements, today])
  const ou = lecture.ou

  // Historique : dépôts et mouvements, du plus récent au plus ancien
  const historique = useMemo(() => [
    ...lecture.depots.map(d => ({ type: 'depot' as const, date: d.depot.date, cle: `${d.depot.date}|${d.depot.created_at}`, d })),
    ...cx.mouvements.map(m => ({ type: 'mouvement' as const, date: m.date, cle: `${m.date}|${m.created_at}`, m })),
  ].sort((a, b) => b.cle.localeCompare(a.cle)), [lecture.depots, cx.mouvements])

  const supprimerDepot = async (l: LectureDepot<SessionComplete>) => {
    const d = l.depot
    const n = l.retraits.length
    const ok = await confirm({
      title: 'Supprimer ce dépôt ?',
      description: `${formatEuros(l.montant)} déposés ${jour(d.date, today)}. ${n > 1 ? `Les ${n} retraits couverts redeviennent` : 'Le retrait couvert redevient'} « à déposer ».`,
      confirmLabel: 'Supprimer', destructive: true,
    })
    if (!ok) return
    if (await essayer(() => cx.supprimerDepot(d.id), 'Suppression du dépôt impossible')) toast.success('Dépôt supprimé')
  }
  const supprimerMouvement = async (m: MouvementCaisse) => {
    const ok = await confirm({
      title: 'Supprimer ce mouvement ?',
      description: `${LIBELLES_SENS[m.sens]} du ${jour(m.date, today)} : ${m.libelle}.`,
      confirmLabel: 'Supprimer', destructive: true,
    })
    if (!ok) return
    if (await essayer(() => cx.supprimerMouvement(m.id), 'Suppression du mouvement impossible')) toast.success('Mouvement supprimé')
  }

  const exporter = () => {
    try {
      const dates = [...cx.sessions.map(s => s.date), ...cx.depots.map(d => d.date), ...cx.mouvements.map(m => m.date)].sort()
      const du = dates[0] ?? today
      const t = exportRegistreEspeces({ sessions: cx.sessions, depots: cx.depots, couvertures: cx.couvertures, mouvements: cx.mouvements, du, au: today })
      telechargerTexte(nomFichierExport('depots-et-mouvements-especes', du, today), genererCsv(t))
    } catch (e) {
      console.error('[especes] export', e)
      toast.error('Export impossible', { description: e instanceof Error ? e.message : String(e) })
    }
  }

  if (cx.loading) return <Skeleton className="h-64 w-full" />
  if (lecture.erreur || !ou) {
    return (
      <Card><EmptyState compact icon={<AlertTriangle className="h-6 w-6" aria-hidden />} title="Espèces non calculables"
        description={lecture.erreur ?? 'Lecture impossible'} /></Card>
    )
  }

  const caisse = ou.caisse
  return (
    <div className="space-y-6">
      <section aria-labelledby="ou-especes">
        <h2 id="ou-especes" className="mb-3 font-sans text-base font-semibold">Où sont les espèces</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Dans la caisse" icon={<Wallet />} value={<span data-testid="especes-caisse">{formatEuros(caisse?.montant ?? 0)}</span>}
            sub={caisse?.base
              ? `Fond laissé ${jour(caisse.base.date, today)} : ${formatEuros(caisse.base.montant)}${caisse.mouvements.length ? `, ${caisse.apports ? `+ ${formatEuros(caisse.apports)} apportés` : ''}${caisse.apports && caisse.sorties ? ', ' : ''}${caisse.sorties ? `− ${formatEuros(caisse.sorties)} sortis` : ''}` : ''}`
              : caisse ? 'Aucune fin de marché comptée : apports et sorties seulement' : 'Aucune fin de marché comptée'}>
            {caisse && caisse.nonComptees > 0 && (
              <p className="mt-2 text-xs text-warning">Fin de marché sans fond laissé depuis : montant à vérifier.</p>
            )}
            {caisse && caisse.montant < 0 && <p className="mt-2 text-xs text-danger">Plus de sorties que d’espèces : vérifiez les mouvements.</p>}
          </Stat>
          <Stat label="Retiré, à déposer" icon={<ArrowDownToLine />} value={<span data-testid="especes-a-deposer">{formatEuros(ou.aDeposer.montant)}</span>}
            sub={ou.aDeposer.retraits.length ? `${ou.aDeposer.retraits.length} retrait${ou.aDeposer.retraits.length > 1 ? 's' : ''} de fin de marché` : 'Tout est déposé'} />
          <Stat label="Déposé en banque" icon={<Landmark />} value={<span data-testid="especes-depose">{formatEuros(ou.depose.montant)}</span>}
            sub={<>{ou.depose.nb} dépôt{ou.depose.nb > 1 ? 's' : ''}{ou.ecartDepots !== 0 && <> · écarts cumulés <BadgeEcartDepot ecart={ou.ecartDepots} /></>}</>} />
        </div>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Button size="lg" className="w-full sm:w-auto" onClick={() => setDepot({ id: null })} disabled={ou.aDeposer.retraits.length === 0 || !cx.farmId}>
            <Landmark className="h-4 w-4" aria-hidden />Déposer en banque{ou.aDeposer.montant > 0 ? ` · ${formatEuros(ou.aDeposer.montant)}` : ''}
          </Button>
          <Button size="lg" variant="secondary" className="w-full sm:w-auto" onClick={() => setMouvement({ m: null })} disabled={!cx.farmId}>
            <Plus className="h-4 w-4" aria-hidden />Apport ou sortie de caisse
          </Button>
        </div>
      </section>

      <Card>
        <CardHeader title="Retraits à déposer" description="Espèces sorties de la caisse à la fin des marchés, du plus ancien au plus récent" icon={<Banknote className="h-4 w-4" />} />
        <CardContent>
          {ou.aDeposer.retraits.length === 0 ? (
            <p className="text-sm text-fg-muted">Aucun retrait en attente de dépôt.</p>
          ) : (
            <ul className="divide-y divide-border" aria-label="Retraits à déposer">
              {ou.aDeposer.retraits.map(r => (
                <li key={r.session.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 truncate">{r.session.lieu} <span className="text-fg-subtle">· {jour(r.session.date, today)}</span></span>
                  <span className="num font-semibold">{formatEuros(r.montant)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <section aria-labelledby="historique-especes">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="historique-especes" className="font-sans text-base font-semibold">Dépôts et mouvements</h2>
          <Button variant="secondary" size="sm" onClick={exporter} disabled={historique.length === 0 && cx.sessions.length === 0}>
            <Download className="h-4 w-4" aria-hidden />Export (CSV)
          </Button>
        </div>
        {historique.length === 0 ? (
          <Card><EmptyState compact icon={<Landmark className="h-5 w-5" />} title="Aucun dépôt ni mouvement"
            description="Les dépôts en banque et les apports ou sorties de caisse apparaissent ici." /></Card>
        ) : (
          <ul className="space-y-2">
            {historique.map(h => h.type === 'depot' ? (
              <li key={`d-${h.d.depot.id}`} className="rounded-xl border border-border bg-surface p-3 shadow-xs"
                aria-label={`Dépôt du ${jour(h.d.depot.date, today)}`}>
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-fg">Dépôt en banque</p>
                    <p className="text-xs text-fg-subtle">{jour(h.d.depot.date, today)}{h.d.depot.notes ? ` · ${h.d.depot.notes}` : ''}</p>
                  </div>
                  <div className="text-right">
                    <p className="num text-base font-semibold text-fg">{formatEuros(h.d.montant)}</p>
                    <BadgeEcartDepot ecart={h.d.ecart} />
                  </div>
                </div>
                <p className="num mt-2 text-xs text-fg-muted">
                  Couvre {h.d.retraits.map(r => `${r.session.lieu} du ${jour(r.session.date, today)} (${formatEuros(r.montant)})`).join(', ')}
                  {' '}· retraits {formatEuros(h.d.couvert)}
                </p>
                {cx.depotsRapproches.has(h.d.depot.id) && (
                  <p className="mt-1 flex items-center gap-1 text-xs text-primary"><Link2 className="h-3.5 w-3.5" aria-hidden />
                    Rapproché du relevé{cx.depotsRapproches.get(h.d.depot.id) ? ` (${jour(cx.depotsRapproches.get(h.d.depot.id)!, today)})` : ''}</p>
                )}
                <div className="mt-2 flex justify-end gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setDepot({ id: h.d.depot.id })} aria-label={`Modifier le dépôt du ${jour(h.d.depot.date, today)}`}>
                    <Pencil className="h-4 w-4" aria-hidden />Modifier
                  </Button>
                  <Button variant="danger-ghost" size="sm" onClick={() => supprimerDepot(h.d)}
                    disabled={cx.depotsRapproches.has(h.d.depot.id)}
                    title={cx.depotsRapproches.has(h.d.depot.id) ? 'Rapproché du relevé : défaites le rapprochement (Gestion, Banque) avant de le supprimer' : undefined}
                    aria-label={`Supprimer le dépôt du ${jour(h.d.depot.date, today)}`}>
                    <Trash2 className="h-4 w-4" aria-hidden />Supprimer
                  </Button>
                </div>
              </li>
            ) : (
              <li key={`m-${h.m.id}`} className="rounded-xl border border-border bg-surface p-3 shadow-xs"
                aria-label={`${LIBELLES_SENS[h.m.sens]} du ${jour(h.m.date, today)}`}>
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-fg">{h.m.libelle}</p>
                    <p className="text-xs text-fg-subtle">{LIBELLES_SENS[h.m.sens]} · {jour(h.m.date, today)}</p>
                  </div>
                  <p className={cn('num text-base font-semibold', h.m.sens === 'apport' ? 'text-primary' : 'text-fg')}>
                    {h.m.sens === 'apport' ? '+' : '−'}{formatEuros(eurosEnCentimes(h.m.montant))}
                  </p>
                </div>
                <div className="mt-2 flex justify-end gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setMouvement({ m: h.m })} aria-label={`Modifier le mouvement du ${jour(h.m.date, today)}`}>
                    <Pencil className="h-4 w-4" aria-hidden />Modifier
                  </Button>
                  <Button variant="danger-ghost" size="sm" onClick={() => supprimerMouvement(h.m)} aria-label={`Supprimer le mouvement du ${jour(h.m.date, today)}`}>
                    <Trash2 className="h-4 w-4" aria-hidden />Supprimer
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {depot && <DialogueDepot key={depot.id ?? 'nouveau'} cx={cx} id={depot.id} today={today} onClose={() => setDepot(null)} />}
      {mouvement && <DialogueMouvement key={mouvement.m?.id ?? 'nouveau'} cx={cx} m={mouvement.m} today={today} onClose={() => setMouvement(null)} />}
    </div>
  )
}

// ------------------------------------------------------------
// Dépôt en banque
// ------------------------------------------------------------
function DialogueDepot({ cx, id, today, onClose }: { cx: Cx; id: string | null; today: string; onClose: () => void }) {
  const existant = id ? cx.depots.find(d => d.id === id) ?? null : null
  const rapproche = id ? cx.depotsRapproches.has(id) : false
  // Retraits proposés : non couverts, plus ceux de ce dépôt s'il est modifié
  const disponibles = useMemo(() => retraitsADeposer(cx.sessions, cx.couvertures, { depot: id }), [cx.sessions, cx.couvertures, id])
  const [date, setDate] = useState(existant?.date ?? today)
  const [choisis, setChoisis] = useState<string[]>(() => existant
    ? cx.couvertures.filter(c => c.depot_id === id).map(c => c.session_id)
    : disponibles.map(r => r.session.id))
  // null : montant proposé (somme des retraits cochés) ; texte : saisi
  const [montant, setMontant] = useState<string | null>(existant ? formatSaisie(eurosEnCentimes(existant.montant)) : null)
  const [notes, setNotes] = useState(existant?.notes ?? '')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)

  const somme = disponibles.filter(r => choisis.includes(r.session.id)).reduce((s, r) => s + r.montant, 0)
  const montantEffectif = montant ?? (somme > 0 ? formatSaisie(somme) : '')
  const saisie: SaisieDepot = { date, montant: montantEffectif, notes, sessions: disponibles.filter(r => choisis.includes(r.session.id)).map(r => r.session.id) }
  const a = analyserDepot(saisie, disponibles)
  const err = (k: keyof SaisieDepot) => (tried || (k === 'montant' && a.erreurs.montant === 'Montant illisible') ? a.erreurs[k] : undefined)
  const basculer = (sid: string) => setChoisis(c => c.includes(sid) ? c.filter(x => x !== sid) : [...c, sid])

  const enregistrer = async () => {
    setTried(true)
    if (!a.valide || !cx.farmId) return
    setBusy(true)
    const ok = await essayer(() => cx.enregistrerDepot(payloadDepot(saisie, a, { farm_id: cx.farmId!, id })), 'Enregistrement du dépôt impossible')
    setBusy(false)
    if (!ok) return
    toast.success(id ? 'Dépôt modifié' : 'Dépôt enregistré', {
      description: `${formatEuros(a.montant ?? 0)}${a.ecart ? ` · ${a.ecart > 0 ? 'déposé en plus' : 'déposé en moins'} : ${formatEuros(Math.abs(a.ecart))}` : ''}`,
    })
    onClose()
  }

  return (
    <Dialog open onOpenChange={o => !o && onClose()} title={id ? 'Modifier le dépôt' : 'Déposer en banque'} size="md"
      description="Cochez les retraits de fin de marché que couvre ce dépôt, puis indiquez le montant réellement déposé."
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button>
        <Button onClick={enregistrer} loading={busy}>{id ? 'Enregistrer les modifications' : 'Enregistrer le dépôt'}{a.montant ? ` · ${formatEuros(a.montant)}` : ''}</Button></>}>
      <div className="space-y-4">
        <Field label="Date du dépôt" error={err('date')}>
          <Input className="h-12" type="date" value={date} max={today} onChange={e => setDate(e.target.value)} />
        </Field>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-fg">Retraits couverts</legend>
          {disponibles.length === 0 ? <p className="text-sm text-fg-muted">Aucun retrait à déposer.</p> : (
            <ul className="space-y-1.5">
              {disponibles.map(r => {
                const apres = !!date && r.session.date > date
                return (
                  <li key={r.session.id}>
                    <label className={cn('flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm',
                      choisis.includes(r.session.id) ? 'border-primary bg-primary-soft/40' : 'border-border')}>
                      <input type="checkbox" className="h-5 w-5 shrink-0 accent-primary" checked={choisis.includes(r.session.id)}
                        onChange={() => basculer(r.session.id)} />
                      <span className="min-w-0 flex-1">{r.session.lieu} <span className="text-fg-subtle">· {jour(r.session.date, today)}</span>
                        {apres && <span className="block text-xs text-danger">Après la date du dépôt</span>}</span>
                      <span className="num font-semibold">{formatEuros(r.montant)}</span>
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
          {err('sessions') && <p className="mt-1.5 text-xs font-medium text-danger">{err('sessions')}</p>}
        </fieldset>
        <Montant id="depot-montant" grand label="Montant déposé" value={montantEffectif} onChange={setMontant} error={err('montant')}
          hint={rapproche ? 'Rapproché du relevé : le montant ne peut pas descendre sous le montant rapproché.' : 'Celui du bordereau de dépôt'} />
        <div className="space-y-1.5 rounded-xl border border-border px-4 py-3 text-sm" aria-live="polite">
          <div className="num flex justify-between gap-3 text-fg-muted"><span>Retraits couverts</span><span className="font-semibold text-fg">{formatEuros(a.couvert)}</span></div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-fg-muted">Écart (déposé − retraits)</span>
            <span data-testid="ecart-depot">{a.ecart === null ? <Badge tone="neutral">Montant à saisir</Badge> : <BadgeEcartDepot ecart={a.ecart} />}</span>
          </div>
        </div>
        <Field label="Notes" hint="Facultatif : n° de bordereau, agence…" error={err('notes')}>
          <Textarea rows={2} value={notes} maxLength={500} onChange={e => setNotes(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  )
}

// ------------------------------------------------------------
// Apport ou sortie de caisse
// ------------------------------------------------------------
function DialogueMouvement({ cx, m, today, onClose }: { cx: Cx; m: MouvementCaisse | null; today: string; onClose: () => void }) {
  const [s, setS] = useState<SaisieMouvement>(() => m
    ? { date: m.date, sens: m.sens, montant: formatSaisie(eurosEnCentimes(m.montant)), libelle: m.libelle }
    : { date: today, sens: 'apport', montant: '', libelle: '' })
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const a = analyserMouvement(s)
  const lu = lireMontantSaisi(s.montant)
  const err = (k: keyof SaisieMouvement) => (tried || (k === 'montant' && lu === 'invalide') ? a.erreurs[k] : undefined)
  const enregistrer = async () => {
    setTried(true)
    if (!a.valide || !cx.farmId) return
    setBusy(true)
    const ok = await essayer(() => cx.enregistrerMouvement(payloadMouvement(s, a, { farm_id: cx.farmId!, id: m?.id ?? null })), 'Enregistrement du mouvement impossible')
    setBusy(false)
    if (!ok) return
    toast.success(m ? 'Mouvement modifié' : 'Mouvement enregistré', { description: `${LIBELLES_SENS[s.sens]} : ${formatEuros(a.montant ?? 0)}` })
    onClose()
  }
  return (
    <Dialog open onOpenChange={o => !o && onClose()} title={m ? 'Modifier le mouvement' : 'Apport ou sortie de caisse'} size="sm"
      description="Entre deux marchés : monnaie apportée pour le fond, ou achat payé avec les espèces de la caisse. Le fond proposé à la prochaine fin de marché en tient compte."
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button>
        <Button onClick={enregistrer} loading={busy}>{m ? 'Enregistrer les modifications' : 'Enregistrer le mouvement'}</Button></>}>
      <div className="space-y-4">
        <Segmented size="lg" label="Sens du mouvement" value={s.sens} onChange={(v: SensMouvement) => setS(x => ({ ...x, sens: v }))}
          options={[{ value: 'apport', label: 'Apport au fond' }, { value: 'sortie', label: 'Sortie de caisse' }]} />
        <Field label="Date" error={err('date')}>
          <Input className="h-12" type="date" value={s.date} max={today} onChange={e => setS(x => ({ ...x, date: e.target.value }))} />
        </Field>
        <Montant id="mouvement-montant" grand label="Montant" value={s.montant} onChange={v => setS(x => ({ ...x, montant: v }))} error={err('montant')} />
        <Field label="Libellé" error={err('libelle')} hint={s.sens === 'sortie' ? 'La dépense se saisit aussi dans Dépenses, avec son justificatif.' : undefined}>
          <Input className="h-12" value={s.libelle} maxLength={120} placeholder={s.sens === 'apport' ? 'Monnaie retirée à la banque' : 'Ficelle achetée au marché'}
            onChange={e => setS(x => ({ ...x, libelle: e.target.value }))} />
        </Field>
      </div>
    </Dialog>
  )
}
