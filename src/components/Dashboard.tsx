'use client'
import { useMemo } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { toast } from 'sonner'
import { CalendarClock, ChevronRight, Coins, Fence, Flower, Ruler, Store, Target } from 'lucide-react'
import { getPlantingStatus } from '@/lib/types'
import type { PlantingFull } from '@/lib/types'
import {
  bornesSaison, chiffreAffaires, grouperParEcheance, potentielDeLaPeriode, surfacesFerme, syntheseParCanal,
  type PlantingPrevision, type Tache, type VenteCalcul,
} from '@/lib/domain'
import { formatEuros } from '@/lib/domain/montants'
import { ModifierObjectif, objectifCentimes } from '@/components/saisons/ObjectifCA'
import { useTaches, type UseTaches } from '@/hooks/useTaches'
import { TacheLigne } from '@/components/taches/TacheLigne'
import { CarteSaisonSuivante } from '@/components/saisons/SaisonSuivante'
import { Button, Card, CardHeader, CardContent, EmptyState, Progress, Skeleton, Stat } from '@/components/ui'
import { HBarChart } from '@/components/charts/HBarChart'
import { SegmentedBar } from '@/components/charts/SegmentedBar'
import { useUI } from '@/components/shell/ui-context'
import { photos } from '@/lib/images'

/** Centimes affichés en euros ronds (affichage seulement, les calculs restent en centimes). */
const eurosRonds = (c: number) => `${Math.round(c / 100).toLocaleString('fr-FR')} €`

/** Une section de la carte « Prochaines tâches ». */
function GroupeTaches({ titre, taches, ton, max, tk }: {
  titre: string; taches: Tache[]; ton?: 'danger'; max: number; tk: UseTaches
}) {
  if (taches.length === 0) return null
  const visibles = taches.slice(0, max)
  return (
    <section>
      <h4 className={`flex items-center gap-2 pt-3 font-sans text-2xs font-semibold uppercase tracking-wide ${ton === 'danger' ? 'text-danger' : 'text-fg-subtle'}`}>
        {titre}<span className="num font-normal normal-case tracking-normal">{taches.length}</span>
      </h4>
      <ul className="divide-y divide-border">
        {visibles.map(t => (
          <TacheLigne key={t.cle} t={t} equipe={tk.equipe} aujourdhui={tk.aujourdhui} compact
            onCocher={async (x, fait) => { if (await tk.cocher(x, fait) && fait) toast.success('Tâche faite', { description: x.title }) }} />
        ))}
      </ul>
      {taches.length > max && <p className="pb-1 text-xs text-fg-subtle">et {taches.length - max} autre{taches.length - max > 1 ? 's' : ''}…</p>}
    </section>
  )
}

/** « 2 plantations hors prévisionnel », comme l'Analytique. */
function libelleHorsPrevisionnel(n: number): string {
  return `${n} plantation${n > 1 ? 's' : ''} hors prévisionnel (donnée manquante)`
}

export default function Dashboard({ ctx, onNav }: { ctx: any; onNav?: (id: string) => void }) {
  const ui = useUI()
  const tk = useTaches(ctx)
  const groupes = useMemo(() => grouperParEcheance(tk.taches, tk.aujourdhui), [tk.taches, tk.aujourdhui])
  const aFaireSemaine = groupes.cette_semaine.filter(t => !t.fait).length
  const plantings: PlantingFull[] = ctx.plantings
  const sales = ctx.sales || []
  const season = ctx.activeSeason

  // CA et tiges potentiels : récoltes prévues dans l'année civile de la saison active, toutes
  // plantations de la ferme (vivaces comprises), même calcul et même total que l'Analytique
  // « Année N » et le récapitulatif du Calendrier. Plantations sans dates : listées, hors total.
  const toutesFerme: PlantingFull[] = ctx.farmPlantingsTout?.length ? ctx.farmPlantingsTout
    : ctx.farmPlantings?.length ? ctx.farmPlantings : plantings
  const annee: number | null = Number.isInteger(season?.year) ? season.year : null
  const potentiel = useMemo(() => {
    if (annee === null) return null
    try { return { ...potentielDeLaPeriode(toutesFerme as PlantingPrevision[], bornesSaison(annee)), erreur: null } } catch (e) {
      console.error('[tableau de bord] CA potentiel', e)
      return { tiges: 0, centimes: 0, non_calculables: [], erreur: e instanceof Error ? e.message : String(e) }
    }
  }, [toutesFerme, annee])
  // Surface cultivable : somme des planches (la surface déclarée des jardins peut différer)
  const surfaces = surfacesFerme(ctx.gardens || [])
  const enRecolte = plantings.filter((p: PlantingFull) => getPlantingStatus(p) === 'En récolte').length
  const actives = plantings.filter((p: PlantingFull) => getPlantingStatus(p) !== 'Terminé').length

  // CA réalisé : ventes de la saison, en centimes, même calcul que l'écran Ventes
  const ventesC = chiffreAffaires(sales as VenteCalcul[])
  // Objectif en centimes ; null = non renseigné (jamais de valeur inventée)
  const goalC = objectifCentimes(season?.revenue_goal)
  const pct = goalC ? Math.min(100, (ventesC / goalC) * 100) : 0

  const now = new Date()

  const channels = ['Marché', 'Fleuriste', 'Abo.', 'Mariage', 'Deuil']
  const channelFull = ['Marché', 'Fleuriste', 'Abonnements', 'Mariage', 'Deuil']
  const parCanal = new Map(syntheseParCanal(sales as VenteCalcul[]).map(x => [x.cle, x.total_centimes]))
  const channelCA = channelFull.map(c => parCanal.get(c) ?? 0)

  const typeCounts = [
    { label: 'RR — Récolte répétitive', value: plantings.filter((p: PlantingFull) => p.culture_type === 'RR').length, colorClass: 'bg-chart-1' },
    { label: 'MP — Moyen producteur', value: plantings.filter((p: PlantingFull) => p.culture_type === 'MP').length, colorClass: 'bg-chart-2' },
    { label: 'RU — Récolte unique', value: plantings.filter((p: PlantingFull) => p.culture_type === 'RU').length, colorClass: 'bg-chart-3' },
  ]

  const firstName = (ctx.profile?.owner_name || '').trim().split(/\s+/)[0]
  const hour = now.getHours()
  const hello = hour < 5 || hour >= 18 ? 'Bonsoir' : 'Bonjour'
  const today = now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })

  const go = (id: string, intent?: 'new-sale' | 'new-garden') => {
    onNav?.(id)
    if (intent) ui.sendIntent(intent)
  }

  return (
    <div className="space-y-6">
      <CarteSaisonSuivante ctx={ctx} />
      {/* Bandeau d'accueil */}
      <section className="relative overflow-hidden rounded-2xl shadow-card">
        <Image src={photos.champPavotsDores} alt="" fill priority sizes="(min-width: 1280px) 1200px, 100vw"
          className="object-cover object-[50%_60%]" placeholder="blur" />
        <div className="absolute inset-0 bg-gradient-to-r from-[rgb(18_28_16/0.86)] via-[rgb(18_28_16/0.6)] to-[rgb(18_28_16/0.05)]" />
        <div className="relative flex flex-col gap-5 px-5 py-7 text-white sm:px-8 sm:py-9 md:flex-row md:items-end md:justify-between">
          <div className="max-w-xl">
            <p className="text-sm text-white/80 first-letter:uppercase">{today}</p>
            <h1 className="mt-1 text-[1.9rem] leading-tight text-white sm:text-[2.4rem]">
              {hello}{firstName ? ` ${firstName}` : ''}
            </h1>
            <p className="mt-2 text-sm text-white/85">
              {season?.name || 'Saison en cours'} · {actives} plantation{actives > 1 ? 's' : ''} en cours ou à venir
              {enRecolte > 0 && <> · {enRecolte} en récolte</>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="md" className="!bg-white !text-[rgb(31_36_30)] hover:!bg-white/90" onClick={() => go('ventes', 'new-sale')}>
              <Store className="h-4 w-4" />Nouvelle vente
            </Button>
          </div>
        </div>
      </section>

      {plantings.length === 0 ? (
        <Card>
          <EmptyState image={photos.semisGodets} title="Votre saison est prête à être semée"
            description="Créez vos jardins et planches, puis affectez des cultures : le calendrier, les besoins en graines et le prévisionnel se calculent tout seuls."
            action={<Button onClick={() => go('jardins', 'new-garden')}><Fence className="h-4 w-4" />Créer un jardin</Button>} />
        </Card>
      ) : null}

      {/* KPI */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Stat className="col-span-2 xl:col-span-1" label="CA réalisé" icon={<Target />}
          value={eurosRonds(ventesC)}
          sub={goalC === null
            ? <span className="inline-flex items-center gap-1">Objectif non renseigné <ModifierObjectif ctx={ctx} /></span>
            : <span className="inline-flex items-center gap-1">Objectif {formatEuros(goalC)} · <strong className="font-semibold text-fg">{pct.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</strong> <ModifierObjectif ctx={ctx} /></span>}>
          {goalC !== null && <Progress value={pct} className="mt-3" label="Progression vers l’objectif de chiffre d’affaires" />}
        </Stat>
        <Stat label="CA potentiel" icon={<Coins />} value={potentiel === null ? 'non calculable' : potentiel.erreur ? 'non calculable' : eurosRonds(potentiel.centimes)}
          sub={potentiel?.erreur
            ? <span className="text-danger">{potentiel.erreur}</span>
            : potentiel && potentiel.non_calculables.length > 0
              ? <span className="text-warning" data-testid="ca-sans-floraison">Récoltes prévues en {annee} · {libelleHorsPrevisionnel(potentiel.non_calculables.length)}</span>
              : annee === null ? 'saison non renseignée' : `récoltes prévues en ${annee}, toutes plantations`} />
        <Stat label="Tiges potentielles" icon={<Flower />} value={potentiel === null || potentiel.erreur ? 'non calculable' : potentiel.tiges.toLocaleString('fr-FR')}
          sub={annee === null ? 'saison non renseignée' : `tiges nettes récoltées en ${annee}`} />
        <Stat className="col-span-2 sm:col-span-1" label="Surface cultivée" icon={<Ruler />} value={`${surfaces.planches_m2.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} m²`}
          sub={`${surfaces.nb_planches} planches dans ${(ctx.gardens || []).length} jardins${surfaces.jardins_m2 !== surfaces.planches_m2 ? ` (${surfaces.jardins_m2.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} m² déclarés)` : ''}`} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        {/* Prochaines tâches */}
        <Card className="lg:col-span-3">
          <CardHeader title="Prochaines tâches"
            description={tk.loading ? 'Chargement…' : `${aFaireSemaine} à faire cette semaine${groupes.en_retard.length ? ` · ${groupes.en_retard.length} en retard` : ''}`}
            icon={<CalendarClock className="h-4 w-4" />}
            action={<Link href="/#taches" onClick={e => { if (onNav) { e.preventDefault(); onNav('taches') } }}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-btn px-3 text-xs font-medium text-primary hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Voir le mois<ChevronRight className="h-3.5 w-3.5" aria-hidden /></Link>} />
          <CardContent className="pt-1">
            {tk.loading ? (
              <div className="space-y-2 pt-3">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-11 w-full" />)}</div>
            ) : groupes.en_retard.length + groupes.cette_semaine.length + groupes.semaine_prochaine.length === 0 ? (
              <EmptyState compact icon={<CalendarClock className="h-5 w-5" />} title="Rien à prévoir"
                description="Aucune tâche cette semaine ni la suivante." />
            ) : (
              <>
                <GroupeTaches titre="En retard" ton="danger" taches={groupes.en_retard} max={3} tk={tk} />
                <GroupeTaches titre="Cette semaine" taches={groupes.cette_semaine} max={6} tk={tk} />
                <GroupeTaches titre="Semaine prochaine" taches={groupes.semaine_prochaine} max={4} tk={tk} />
              </>
            )}
          </CardContent>
        </Card>

        {/* Types de cultures */}
        <Card className="lg:col-span-2">
          <CardHeader title="Cultures par type" description={`${plantings.length} plantations rattachées à la saison ${season?.name ?? ''}`} />
          <CardContent>
            <SegmentedBar items={typeCounts} unit="plantations" />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader title="CA réel par canal" description={`${sales.length} ventes de la saison · ${eurosRonds(ventesC)}`}
          action={<Button variant="ghost" size="sm" onClick={() => go('ventes')}>Ventes</Button>} />
        <CardContent>
          {sales.length > 0
            ? <HBarChart data={channels.map((c, i) => ({ label: c, value: channelCA[i] / 100 }))} format={v => `${Math.round(v).toLocaleString('fr-FR')} €`} seriesName="CA réel" />
            : <EmptyState compact icon={<Store className="h-5 w-5" />} title="Aucune vente pour l’instant"
                action={<Button variant="secondary" size="sm" onClick={() => go('ventes', 'new-sale')}>Enregistrer une vente</Button>} />}
        </CardContent>
      </Card>
    </div>
  )
}
