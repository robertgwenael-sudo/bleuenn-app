'use client'
import { useState } from 'react'
import { toast } from 'sonner'
import { ArrowRight, CalendarCheck, Copy, Shovel, Trash2, Undo2, X } from 'lucide-react'
import type { PlantingFull, CultureCatalog } from '@/lib/types'
import { Badge, Button, Field, Input, SearchInput, Select, TypeBadge, TYPE_LABEL, cn, useConfirm } from '@/components/ui'
import {
  ajouterJours, conflitsSiAjout, cycleDe, dateSuggeree, delaiAConfirmer, estDateValide, estSansFin, floraisonARenseigner, formatJourMois,
  libreAPartirDu, periodeOccupation, premiereRecolte, segmentsOccupation, dureeJours, type CycleCulture, type PlantingOccupation,
  calculerProduction, eurosEnCentimes, formatEuros, tauxDeLaFerme, texteCalcul, type TauxPertes,
  RACCOURCIS_SEMAINES, dateSuccession, decalageParDefaut, joursEffectifs, lireDecalage, lirePrixPlantation, lireRendementPlantation,
  texteSurcharge, valeurSurcharge, type Surcharge,
} from '@/lib/domain'
import { AvertissementSaisie, calculables, periodeSure } from './Occupation'
import { CycleBadge } from './Cycle'
// 015 : capacité des tables de semis, alerte non bloquante
import { useControlePepiniere } from '@/hooks/useControlePepiniere'
import { AlertePepiniere } from '@/components/semis/AlertePepiniere'
// 016 : saison proposée = année de la première récolte, modifiable
import { ChoixSaison } from '@/components/saisons/ChoixSaison'

// ─── Vérification d'occupation (toutes saisons, par dates) ──────────
// Le calcul vient du domaine (`conflitsSiAjout`, `libreAPartirDu`) et porte
// sur TOUTES les plantations de la planche, quelle que soit leur saison.
// Un conflit avertit mais n'empêche jamais d'enregistrer.
// 013 : une vivace occupe la planche jusqu'à son arrachage ; un plant
// acheté ne passe pas en cellule (la date saisie est la plantation).
// Vivace / bisannuelle : la récolte suit le début de floraison ; sans lui,
// pas de dates de récolte (null), jamais devinées.
type Cycle = { jc: number; jch: number; jr: number; semisDirect: boolean; cycle: CycleCulture; floraison: string | null; delai: number | null }

/**
 * Cycle d'une culture du catalogue ; `o` : surcharges de jours d'une
 * plantation existante, appliquées comme le fait le trigger.
 */
function cycleCulture(c: CultureCatalog, o: Partial<Pick<PlantingFull, 'jours_cellule_override' | 'jours_champ_override' | 'jours_recolte_override'>> = {}): Cycle {
  const j = joursEffectifs(c, o, false)
  return {
    jc: j.jc, jch: j.jch, jr: j.jr,
    semisDirect: !!c.semis_direct, cycle: cycleDe(c),
    floraison: c.debut_floraison ?? null, delai: c.delai_premiere_floraison_jours ?? null,
  }
}

function datesProjet(date: string, c: Cycle, achatPlant: boolean) {
  const plantation = ajouterJours(date, achatPlant ? 0 : c.jc)
  const recolte = premiereRecolte({ jours_champ: c.jch, cycle: c.cycle, debut_floraison: c.floraison, delai_premiere_floraison_jours: c.delai }, plantation)
  const fin = recolte ? ajouterJours(recolte, c.jr) : null
  return { semis: date, plantation, recolte, fin, achatPlant }
}

/** Nombre de jours entre deux dates ISO (jours civils, sans fuseau). */
function ecartJours(a: string, b: string): number {
  return Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86400000)
}
const nbJ = (n: number) => `${n} jour${n > 1 ? 's' : ''}`

type Projet = { id: string; dateSemis: string; surface: number; cycle: Cycle | null; cultureName: string; achatPlant: boolean; arracheeLe?: string | null }

function occupationProjet(ctx: any, projet: Projet): PlantingOccupation | null {
  if (!projet.cycle || !estDateValide(projet.dateSemis)) return null
  const dates = datesProjet(projet.dateSemis, projet.cycle, projet.achatPlant)
  return {
    id: projet.id, surface_m2: projet.surface, date_semis: projet.dateSemis, date_plantation: dates.plantation,
    date_fin: dates.fin as string, semis_direct: projet.cycle.semisDirect, culture_name: projet.cultureName,
    season_name: ctx.activeSeason?.name, season_year: ctx.activeSeason?.year,
    cycle: projet.cycle.cycle, arrachee_le: projet.arracheeLe ?? null,
  }
}

function infosPlanche(ctx: any, plancheId: string) {
  let plancheM2 = 0, plancheName = ''
  for (const g of (ctx.gardens || [])) {
    for (const pl of (g.planches || [])) {
      if (pl.id === plancheId) { plancheM2 = Number(pl.surface_m2); plancheName = `${g.name} · ${pl.name}` }
    }
  }
  // 013 : toutes les plantations, y compris celles sans dates de récolte (elles occupent la planche)
  const source: PlantingFull[] = ctx.farmPlantingsTout?.length ? ctx.farmPlantingsTout
    : ctx.farmPlantings?.length ? ctx.farmPlantings : (ctx.plantings || [])
  return { plancheM2, plancheName, voisines: calculables(source.filter(p => p.planche_id === plancheId)) }
}

/**
 * `autresProjets` : les autres cultures saisies en même temps (multi-sélection),
 * comptées comme si elles étaient déjà plantées.
 */
function verifierOccupation(ctx: any, plancheId: string, projet: Projet, autresProjets: PlantingOccupation[] = []) {
  const { plancheM2, plancheName, voisines } = infosPlanche(ctx, plancheId)
  const autres: PlantingOccupation[] = [...voisines.filter(p => p.id !== projet.id), ...autresProjets]
  const out = { plancheM2, plancheName, voisines, autres, conflits: [] as ReturnType<typeof conflitsSiAjout>,
    picAutres: 0, libre: null as string | null, semisSuggere: null as string | null, dates: null as ReturnType<typeof datesProjet> | null }
  const p = occupationProjet(ctx, projet)
  if (!p || !projet.cycle) return out
  out.dates = datesProjet(projet.dateSemis, projet.cycle, projet.achatPlant)
  const periode = periodeOccupation(p)
  out.picAutres = segmentsOccupation(autres, periode).reduce((m, s) => Math.max(m, s.surface_occupee), 0)
  if (projet.surface > 0) {
    out.conflits = conflitsSiAjout({ surface_m2: plancheM2 }, autres, p)
    if (out.conflits.length && !estSansFin(periode.fin)) {
      out.libre = libreAPartirDu({ surface_m2: plancheM2 }, autres, projet.surface, periode.debut, dureeJours(periode))
      out.semisSuggere = out.libre
        ? (projet.cycle.semisDirect || projet.achatPlant ? out.libre : ajouterJours(out.libre, -projet.cycle.jc))
        : null
    }
  }
  return out
}

const fmtM2 = (x: number) => String(Math.round(x * 100) / 100).replace('.', ',')
const fmtDate = (d: string | null, anneeRef: number) => (d ? formatJourMois(d, anneeRef) : null)

/** « jusqu'au 15 mai » ou « vivace en place ». */
function jusquA(p: PlantingFull, anneeRef: number) {
  const per = periodeSure(p)
  if (!per) return 'dates incomplètes'
  return estSansFin(per.fin) ? 'vivace en place' : `jusqu’au ${formatJourMois(per.fin, anneeRef)}`
}

// ─── Aperçu des dates calculées ─────────────────────
function DatesPreview({ title, plantation, recolte, fin, vivace, compact, delaiNonConfirme, isos }: {
  title: string; plantation: string; recolte: string | null; fin: string | null; vivace?: boolean; compact?: boolean; delaiNonConfirme?: boolean
  /** Dates ISO du projet : servent à afficher la durée de chaque phase. */
  isos?: { semis: string; plantation: string; recolte: string | null; fin: string | null; achatPlant: boolean } | null
}) {
  // Sans début de floraison (vivace, bisannuelle) : aucune date de récolte, jamais devinée
  if (!recolte || !fin) {
    return (
      <p role="status" className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-fg">
        <strong className="text-warning">Floraison à renseigner</strong> : sans début de floraison au catalogue, pas de dates de récolte.
        La plantation occupe la planche mais reste hors prévisionnel de CA et hors disponibilités. Plantation le <strong>{plantation}</strong>.
      </p>
    )
  }
  const alerte = delaiNonConfirme && (
    <p className="mt-1 text-xs font-medium text-warning">Délai avant 1re floraison à confirmer : calculé avec 0 jour (prochaine floraison après la plantation).</p>
  )
  // Durée de chaque phase, lue sur les dates elles-mêmes (donc toujours cohérente avec elles)
  const jCellule = isos ? ecartJours(isos.semis, isos.plantation) : null
  const jChamp = isos && isos.recolte ? ecartJours(isos.plantation, isos.recolte) : null
  const jRecolte = isos && isos.recolte && isos.fin ? ecartJours(isos.recolte, isos.fin) : null
  const items: { l: string; v: string; c: string; d?: string }[] = [
    ...(isos ? [{ l: isos.achatPlant ? 'Plant acheté' : 'Semis', v: formatJourMois(isos.semis, Number(isos.semis.slice(0, 4))), c: 'bg-phase-cellule',
      d: isos.achatPlant ? 'pas de cellule' : jCellule === 0 ? 'semis direct au champ' : `${nbJ(jCellule!)} en cellule` }] : []),
    { l: 'Plantation', v: plantation, c: 'bg-phase-champ', d: jChamp !== null ? `${nbJ(jChamp)} au champ avant récolte` : undefined },
    { l: vivace ? '1re récolte' : 'Début récolte', v: recolte, c: 'bg-phase-recolte', d: jRecolte !== null ? `${nbJ(jRecolte)} de récolte` : undefined },
    { l: vivace ? 'Fin 1re récolte' : 'Fin récolte', v: fin, c: 'bg-phase-recolte/60' },
  ]
  if (compact) {
    return (
      <p className="num flex flex-wrap items-center gap-x-1.5 text-xs text-fg-muted">
        {items.map((x, i) => <span key={x.l}>{i > 0 && <ArrowRight className="mr-1.5 inline h-3 w-3 text-fg-subtle" aria-hidden />}{x.l} <strong className="text-fg">{x.v}</strong>{x.d ? ` (${x.d})` : ''}</span>)}
        {vivace && <span>, puis chaque année jusqu’à l’arrachage</span>}
        {alerte}
      </p>
    )
  }
  return (
    <div className="rounded-xl border border-border bg-surface-2/60 p-3.5">
      <p className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-fg">
        <CalendarCheck className="h-3.5 w-3.5 text-primary" aria-hidden />{title}
      </p>
      <ol className={cn('grid gap-2 text-center text-xs', items.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3')}>
        {items.map(x => (
          <li key={x.l} className="rounded-lg bg-surface px-2 py-2 ring-1 ring-border">
            <span className={cn('mx-auto mb-1.5 block h-1 w-6 rounded-full', x.c)} aria-hidden />
            <span className="block text-fg-subtle">{x.l}</span>
            <strong className="mt-0.5 block font-semibold text-fg">{x.v}</strong>
            {x.d && <span className="mt-1 block text-[0.68rem] text-fg-muted">{x.d}</span>}
          </li>
        ))}
      </ol>
      {vivace && <p className="mt-2 text-xs text-fg-muted">Vivace : la récolte revient chaque année aux mêmes dates, la planche reste occupée jusqu’à l’arrachage.</p>}
      {alerte}
    </div>
  )
}

function SurfaceGauge({ pic, total, periodeConnue }: { pic: number; total: number; periodeConnue: boolean }) {
  const pct = total > 0 ? Math.min(100, (pic / total) * 100) : 0
  const libre = Math.max(0, total - pic)
  return (
    <div className="rounded-xl border border-border bg-surface-2/60 p-3.5">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
        <span className="font-semibold text-fg">{periodeConnue ? 'Surface de la planche sur la période' : 'Surface de la planche'}</span>
        <span className="num text-fg-muted">
          {periodeConnue
            ? <>{fmtM2(pic)} / {fmtM2(total)} m² pris par les autres cultures au plus chargé · <strong className={libre > 0 ? 'text-primary' : 'text-danger'}>{fmtM2(libre)} m² libres</strong></>
            : <>{fmtM2(total)} m², choisissez une ou plusieurs cultures</>}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-3">
        <div className={cn('h-full rounded-full transition-all', libre <= 0 ? 'bg-danger' : 'bg-primary')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function CaseAchatPlant({ checked, onChange, label = 'Plant acheté' }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <label className="inline-flex cursor-pointer select-none items-center gap-2 text-xs text-fg" title="Pas de passage en cellule : la date saisie est la date de plantation">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="h-4 w-4 accent-[rgb(var(--primary))]" />
      {label}
    </label>
  )
}

// ─── Culture et planche (modification, duplication) ──────────
function ChoixCulturePlanche({ ctx, cultureId, plancheId, onCulture, onPlanche }: {
  ctx: any; cultureId: string; plancheId: string; onCulture: (id: string) => void; onPlanche: (id: string) => void
}) {
  const catalog: CultureCatalog[] = [...(ctx.catalog || [])].sort((a: CultureCatalog, b: CultureCatalog) => a.name.localeCompare(b.name, 'fr'))
  const gardens: any[] = ctx.gardens || []
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Culture" hint="Dates et estimations recalculées pour la culture choisie.">
        <Select aria-label="Culture de la plantation" className="h-11" value={cultureId} onChange={e => onCulture(e.target.value)}>
          {!catalog.some(c => c.id === cultureId) && <option value={cultureId}>Culture actuelle (hors catalogue)</option>}
          {catalog.map(c => <option key={c.id} value={c.id}>{c.name}{cycleDe(c) !== 'annuelle' ? ` (${cycleDe(c)})` : ''}</option>)}
        </Select>
      </Field>
      <Field label="Planche">
        <Select aria-label="Planche de la plantation" className="h-11" value={plancheId} onChange={e => onPlanche(e.target.value)}>
          {gardens.map(g => (
            <optgroup key={g.id} label={g.name}>
              {(g.planches || []).map((pl: any) => <option key={pl.id} value={pl.id}>{g.name} › {pl.name} ({fmtM2(Number(pl.surface_m2))} m²)</option>)}
            </optgroup>
          ))}
        </Select>
      </Field>
    </div>
  )
}

// ─── Prix et rendement propres à la plantation (prix_override, rendement_override) ──
// Vide = valeur du catalogue (NULL en base). L'estimation reprend les formules
// du trigger 015 (`calculerProduction`), avec les taux de pertes de la ferme.
function tauxFerme(ctx: any): TauxPertes {
  try { return tauxDeLaFerme(ctx.farm) } catch (e) {
    console.error('[plantation] taux de pertes illisibles', e)
    return tauxDeLaFerme(null)
  }
}

function prixCatalogue(c: CultureCatalog | undefined): string {
  if (!c || c.prix_tige === null || c.prix_tige === undefined || Number(c.prix_tige) <= 0) return 'non renseigné'
  try { return formatEuros(eurosEnCentimes(c.prix_tige)) } catch { return 'illisible' }
}
function rendementCatalogue(c: CultureCatalog | undefined): string {
  if (!c || c.rendement_plant === null || c.rendement_plant === undefined || Number(c.rendement_plant) <= 0) return 'non renseigné'
  return `${texteSurcharge(c.rendement_plant)} tige${Number(c.rendement_plant) > 1 ? 's' : ''}`
}

/** Estimation de la plantation saisie : plants, tiges nettes, revenu. */
function estimer(ctx: any, c: CultureCatalog | undefined, surface: number, achatPlant: boolean, jr: number, prix: Surcharge, rendement: Surcharge) {
  if (!c || prix.etat === 'invalide' || rendement.etat === 'invalide') return null
  try {
    return calculerProduction({
      surface_m2: surface, rangs_par_planche: c.rangs_par_planche, espacement_cm: c.espacement_cm,
      graines_par_plant: c.graines_par_plant,
      rendement: rendement.etat === 'ok' ? rendement.valeur : c.rendement_plant,
      prix_tige: prix.etat === 'ok' ? prix.valeur : c.prix_tige,
      jours_recolte: jr, achat_plant: achatPlant, culture_type: c.type,
    }, tauxFerme(ctx))
  } catch (e) {
    console.error('[plantation] estimation', e)
    return null
  }
}

function SurchargesProduction({ culture, prixTxt, rendTxt, onPrix, onRend, prix, rendement, estimation, vivace, nom }: {
  culture: CultureCatalog | undefined; prixTxt: string; rendTxt: string; onPrix: (v: string) => void; onRend: (v: string) => void
  prix: Surcharge; rendement: Surcharge; estimation: ReturnType<typeof estimer>; vivace: boolean; nom?: string
}) {
  const suffixe = nom ? ` : ${nom}` : ''
  return (
    <div className="space-y-3 rounded-xl border border-border p-3.5">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`Prix par tige pour cette plantation (sinon catalogue : ${prixCatalogue(culture)})`}
          error={prix.etat === 'invalide' ? prix.message : undefined}>
          <Input inputMode="decimal" className="h-11" value={prixTxt} onChange={e => onPrix(e.target.value)} placeholder="Prix du catalogue"
            aria-label={`Prix par tige pour cette plantation${suffixe}`} />
        </Field>
        <Field label={`Rendement par plant (sinon catalogue : ${rendementCatalogue(culture)})`}
          error={rendement.etat === 'invalide' ? rendement.message : undefined}>
          <Input inputMode="decimal" className="h-11" value={rendTxt} onChange={e => onRend(e.target.value)} placeholder="Rendement du catalogue"
            aria-label={`Rendement par plant pour cette plantation${suffixe}`} />
        </Field>
      </div>
      <p className="num text-xs text-fg-muted">
        {estimation ? <>
          Plants : <strong className="text-fg">{texteCalcul(estimation.plants)}</strong>
          {' · '}Tiges nettes{vivace ? ' par an' : ''} : <strong className="text-fg">{texteCalcul(estimation.tigesNettes)}</strong>
          {' · '}<output aria-label={`Revenu estimé${suffixe}`}>Revenu estimé{vivace ? ' par an' : ''} : <strong className="text-fg">{texteCalcul(estimation.revenu, formatEuros)}</strong></output>
        </> : <output aria-label={`Revenu estimé${suffixe}`}>Revenu estimé : non calculable tant que la saisie est incomplète.</output>}
      </p>
    </div>
  )
}

// ─── Formulaire modification plantation ──────────────
// (logique identique à celle des anciennes sections Jardins, Calendrier et Vérification)
export function EditPlantingForm({ planting, ctx, onClose, onDupliquer }: {
  planting: PlantingFull; ctx: any; onClose: () => void
  /** Ouvre la duplication ailleurs (titre de fenêtre adapté) ; à défaut, elle s'ouvre à la place du formulaire. */
  onDupliquer?: () => void
}) {
  const [duplication, setDuplication] = useState(false)
  if (duplication) return <DuplicatePlantingForm source={planting} ctx={ctx} onClose={onClose} />
  return <EditPlantingFormContenu planting={planting} ctx={ctx} onClose={onClose} onDupliquer={onDupliquer ?? (() => setDuplication(true))} />
}

function EditPlantingFormContenu({ planting, ctx, onClose, onDupliquer }: { planting: PlantingFull; ctx: any; onClose: () => void; onDupliquer: () => void }) {
  const confirm = useConfirm()
  const today: string = ctx.today
  const [cultureId, setCultureId] = useState(planting.culture_id)
  const [plancheId, setPlancheId] = useState(planting.planche_id)
  const [dateSemis, setDateSemis] = useState(planting.date_semis)
  const [surfaceM2, setSurfaceM2] = useState(planting.surface_m2)
  const [notes, setNotes] = useState(planting.planting_notes ?? planting.notes ?? '')
  const [achatPlant, setAchatPlant] = useState(!!planting.achat_plant)
  const [prixTxt, setPrixTxt] = useState(texteSurcharge(planting.prix_override))
  const [rendTxt, setRendTxt] = useState(texteSurcharge(planting.rendement_override))
  const [dateArrachage, setDateArrachage] = useState(planting.arrachee_le ?? (today >= planting.date_semis ? today : planting.date_semis))
  const [loading, setLoading] = useState(false)
  const pepiniere = useControlePepiniere(ctx)
  const cultureChangee = cultureId !== planting.culture_id
  const plancheChangee = plancheId !== planting.planche_id
  const controlePep = pepiniere.controler({ id: planting.id, culture_id: cultureId, date_semis: dateSemis, surface_m2: surfaceM2, achat_plant: achatPlant, base: cultureChangee ? undefined : planting })

  // Cycle : catalogue de la culture choisie + surcharges de jours de la plantation (comme le trigger)
  const cat: CultureCatalog | undefined = (ctx.catalog || []).find((c: CultureCatalog) => c.id === cultureId)
  const cycle: Cycle = cat ? cycleCulture(cat, planting) : {
    jc: planting.jours_cellule || 0, jch: planting.jours_champ || 0, jr: planting.jours_recolte || 21,
    semisDirect: !!planting.semis_direct, cycle: cycleDe(planting),
    floraison: planting.debut_floraison ?? null, delai: planting.delai_premiere_floraison_jours ?? null,
  }
  const cultureName = cat?.name ?? planting.culture_name
  const vivace = cycle.cycle === 'vivace'
  const v = verifierOccupation(ctx, plancheId, {
    id: planting.id, dateSemis, surface: surfaceM2, cultureName,
    cycle, achatPlant, arracheeLe: planting.arrachee_le,
  })
  const anneeRef = Number((today || dateSemis || '2000').slice(0, 4))
  const prix = lirePrixPlantation(prixTxt)
  const rendement = lireRendementPlantation(rendTxt)
  const estimation = estimer(ctx, cat, surfaceM2, achatPlant, cycle.jr, prix, rendement)
  const saisieInvalide = prix.etat === 'invalide' || rendement.etat === 'invalide'

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!dateSemis || surfaceM2 <= 0 || saisieInvalide) return
    setLoading(true)
    const ok = await ctx.updatePlanting(planting.id, {
      ...(cultureChangee ? { culture_id: cultureId } : {}),
      ...(plancheChangee ? { planche_id: plancheId } : {}),
      date_semis: dateSemis, surface_m2: surfaceM2, notes: notes || null, achat_plant: achatPlant,
      prix_override: valeurSurcharge(prix), rendement_override: valeurSurcharge(rendement),
    })
    setLoading(false)
    if (ok === false) return
    pepiniere.avertir(controlePep, cultureName)
    toast.success(`${cultureName} mis à jour`, {
      description: v.conflits.length ? 'Attention : la planche est en conflit de surface sur cette période.' : `${plancheChangee ? `${v.plancheName}, ` : ''}${achatPlant ? 'plantation' : 'semis'} le ${formatJourMois(dateSemis, anneeRef)}`,
    })
    onClose()
  }

  const arracher = async (date: string | null) => {
    if (date && !estDateValide(date)) return
    setLoading(true)
    const ok = await ctx.updatePlanting(planting.id, { arrachee_le: date })
    setLoading(false)
    if (ok === false) return
    toast.success(date ? `${planting.culture_name} arrachée le ${formatJourMois(date, anneeRef)}` : `Arrachage de ${planting.culture_name} annulé`, {
      description: date ? `La planche se libère le ${formatJourMois(ajouterJours(date, 1), anneeRef)}.` : 'La vivace est de nouveau en place.',
    })
    onClose()
  }

  const handleDelete = async () => {
    const ok = await confirm({
      title: `Supprimer ${planting.culture_name} ?`,
      description: vivace
        ? `Supprimer efface aussi son historique sur ${planting.planche_name}. Pour une vivace retirée du champ, préférez « Arracher ».`
        : `La culture sera retirée de ${planting.planche_name} (${planting.garden_name}), avec ses récoltes enregistrées.`,
      confirmLabel: 'Supprimer',
      destructive: true,
    })
    if (ok) {
      await ctx.deletePlanting(planting.id)
      toast.success(`${planting.culture_name} supprimé de la planche`)
      onClose()
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-xl border border-border bg-surface-2/60 p-3.5 text-xs sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1"><dt className="text-fg-subtle">Type</dt><dd className="mt-0.5 flex flex-wrap items-center gap-1.5 font-medium text-fg"><TypeBadge type={cat?.type ?? planting.culture_type} />{TYPE_LABEL[cat?.type ?? planting.culture_type]}<CycleBadge cycle={cat?.cycle ?? planting.cycle} masquerAnnuelle /></dd></div>
        <div><dt className="text-fg-subtle">Emplacement</dt><dd className="mt-0.5 font-medium text-fg">{plancheChangee ? v.plancheName : `${planting.garden_name} · ${planting.planche_name}`}</dd></div>
        {planting.season_name && <div><dt className="text-fg-subtle">Saison</dt><dd className="mt-0.5 font-medium text-fg">{planting.season_name}</dd></div>}
        {cycle.cycle === 'annuelle'
          ? <div><dt className="text-fg-subtle">Cycle (cellule / champ / récolte)</dt><dd className="num mt-0.5 font-medium text-fg">{achatPlant ? 0 : cycle.jc} / {cycle.jch} / {cycle.jr} j</dd></div>
          : <div><dt className="text-fg-subtle">Floraison (début, délai, récolte)</dt><dd className="num mt-0.5 font-medium text-fg">{cycle.floraison ?? 'à renseigner'}, {cycle.delai ?? 'délai à confirmer'}{cycle.delai != null ? ' j' : ''}, {cycle.jr} j</dd></div>}
      </dl>

      <ChoixCulturePlanche ctx={ctx} cultureId={cultureId} plancheId={plancheId} onCulture={setCultureId} onPlanche={setPlancheId} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={achatPlant ? 'Date de plantation' : 'Date de semis'}>
          <Input type="date" className="h-11" value={dateSemis} onChange={e => setDateSemis(e.target.value)} required />
        </Field>
        <Field label="Surface allouée (m²)"
          hint={v.dates && surfaceM2 > 0 && !v.conflits.length ? `Il restera ${fmtM2(Math.max(0, v.plancheM2 - v.picAutres - surfaceM2))} m² libres au plus chargé.` : undefined}>
          <Input type="number" inputMode="decimal" className="h-11" min={0.5} step={0.5}
            value={surfaceM2} onChange={e => setSurfaceM2(+e.target.value)} />
        </Field>
      </div>
      <CaseAchatPlant checked={achatPlant} onChange={setAchatPlant} label="Plant acheté (pas de passage en cellule)" />

      <AvertissementSaisie projetId={planting.id} conflits={v.conflits} plancheM2={v.plancheM2} surface={surfaceM2} libre={v.libre}
        semisSuggere={v.semisSuggere} dateSemis={dateSemis} onUseDate={setDateSemis} today={today} />
      <AlertePepiniere controle={controlePep} culture={cultureName} />

      {v.dates && <DatesPreview title="Dates recalculées" isos={v.dates} vivace={vivace} delaiNonConfirme={delaiAConfirmer(cat ?? planting)} plantation={formatJourMois(v.dates.plantation, anneeRef)} recolte={fmtDate(v.dates.recolte, anneeRef)} fin={fmtDate(v.dates.fin, anneeRef)} />}

      <SurchargesProduction culture={cat} prixTxt={prixTxt} rendTxt={rendTxt} onPrix={setPrixTxt} onRend={setRendTxt}
        prix={prix} rendement={rendement} estimation={estimation} vivace={vivace} />

      {vivace && !cultureChangee && (
        <section aria-label="Arrachage" className="rounded-xl border border-border p-3.5">
          {planting.arrachee_le ? (
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <p className="text-fg">Arrachée le <strong>{formatJourMois(planting.arrachee_le, anneeRef)}</strong> : la planche est libre depuis le lendemain.</p>
              <Button size="sm" variant="secondary" onClick={() => arracher(null)} disabled={loading} className="sm:ml-auto"><Undo2 className="h-3.5 w-3.5" />Annuler l’arrachage</Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Date d’arrachage" className="min-w-[10rem] flex-1" hint="Dernier jour en place. La vivace ne fleurira plus après.">
                <Input type="date" className="h-11" value={dateArrachage} min={planting.date_semis} onChange={e => setDateArrachage(e.target.value)} />
              </Field>
              <Button variant="secondary" onClick={() => arracher(dateArrachage)} disabled={loading || !estDateValide(dateArrachage) || dateArrachage < planting.date_semis}>
                <Shovel className="h-4 w-4" />Arracher
              </Button>
            </div>
          )}
        </section>
      )}

      <Field label="Notes">
        <Input value={notes} onChange={e => setNotes(e.target.value)} placeholder="Notes optionnelles…" />
      </Field>

      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:items-center">
        <Button variant="danger-ghost" onClick={handleDelete} className="sm:mr-auto">
          <Trash2 className="h-4 w-4" />Supprimer de la planche
        </Button>
        {cycleDe(planting) !== 'vivace' && (
          <Button variant="secondary" onClick={onDupliquer} title="Créer une succession : même culture, même planche, semis décalé">
            <Copy className="h-4 w-4" />Dupliquer
          </Button>
        )}
        <Button variant="secondary" onClick={onClose}>Annuler</Button>
        <Button type="submit" loading={loading} disabled={!dateSemis || surfaceM2 <= 0 || saisieInvalide}>{v.conflits.length ? 'Enregistrer malgré le conflit' : 'Enregistrer'}</Button>
      </div>
    </form>
  )
}

// ─── Duplication d'une plantation (succession) ──────────────────
// Même culture, planche, surface, plant acheté, surcharges ; semis décalé.
// Décalage proposé : la durée de récolte (la succession prend le relais
// quand la précédente finit), raccourcis 1 à 4 semaines, saisie libre.
// Saison proposée = année de la 1re récolte (016). Conflit de surface et
// capacité de la pépinière : alertes non bloquantes.
export function DuplicatePlantingForm({ source, ctx, onClose }: { source: PlantingFull; ctx: any; onClose: () => void }) {
  const today: string = ctx.today
  const decalageInitial = decalageParDefaut(source.jours_recolte)
  const [cultureId, setCultureId] = useState(source.culture_id)
  const [plancheId, setPlancheId] = useState(source.planche_id)
  const [decalageTxt, setDecalageTxt] = useState(decalageInitial === null ? '' : String(decalageInitial))
  const [dateSemis, setDateSemis] = useState(decalageInitial === null ? '' : dateSuccession(source.date_semis, decalageInitial))
  const [surfaceM2, setSurfaceM2] = useState(Number(source.surface_m2))
  const [achatPlant, setAchatPlant] = useState(!!source.achat_plant)
  const [prixTxt, setPrixTxt] = useState(texteSurcharge(source.prix_override))
  const [rendTxt, setRendTxt] = useState(texteSurcharge(source.rendement_override))
  const [seasonId, setSeasonId] = useState('')
  const [loading, setLoading] = useState(false)
  const pepiniere = useControlePepiniere(ctx)

  const memeCulture = cultureId === source.culture_id
  const cat: CultureCatalog | undefined = (ctx.catalog || []).find((c: CultureCatalog) => c.id === cultureId)
  // Surcharges de jours recopiées seulement pour la même culture
  const joursSource = memeCulture ? source : {}
  const cycle: Cycle | null = cat ? cycleCulture(cat, joursSource) : null
  const cultureName = cat?.name ?? source.culture_name
  const vivace = cycle?.cycle === 'vivace'
  const v = verifierOccupation(ctx, plancheId, { id: 'projet:succession', dateSemis, surface: surfaceM2, cultureName, cycle, achatPlant })
  const controlePep = pepiniere.controler({ culture_id: cultureId, date_semis: dateSemis, surface_m2: surfaceM2, achat_plant: achatPlant })
  const anneeRef = Number((today || source.date_semis || '2000').slice(0, 4))
  const prix = lirePrixPlantation(prixTxt)
  const rendement = lireRendementPlantation(rendTxt)
  const estimation = estimer(ctx, cat, surfaceM2, achatPlant, cycle?.jr ?? 21, prix, rendement)
  const decalage = lireDecalage(decalageTxt)
  const valide = estDateValide(dateSemis) && surfaceM2 > 0 && !!cat && prix.etat !== 'invalide' && rendement.etat !== 'invalide'

  const appliquerDecalage = (txt: string) => {
    setDecalageTxt(txt)
    const d = lireDecalage(txt)
    if (d !== null) setDateSemis(dateSuccession(source.date_semis, d))
  }

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!valide) return
    setLoading(true)
    const jours: Record<string, number> = {}
    if (memeCulture) {
      if (source.jours_cellule_override) jours.jours_cellule_override = Number(source.jours_cellule_override)
      if (source.jours_champ_override != null) jours.jours_champ_override = Number(source.jours_champ_override)
      if (source.jours_recolte_override != null) jours.jours_recolte_override = Number(source.jours_recolte_override)
    }
    const cree = await ctx.createPlanting(plancheId, cultureId, dateSemis, surfaceM2, {
      ...jours, achat_plant: achatPlant,
      prix_override: valeurSurcharge(prix), rendement_override: valeurSurcharge(rendement),
      ...(seasonId ? { season_id: seasonId } : {}),
    })
    setLoading(false)
    if (!cree) return
    pepiniere.avertir(controlePep, cultureName)
    toast.success(`${cultureName} dupliqué`, {
      description: `${v.plancheName}, ${achatPlant ? 'plantation' : 'semis'} le ${formatJourMois(dateSemis, anneeRef)}${v.conflits.length ? ', en conflit de surface sur la période' : ''}`,
    })
    onClose()
  }

  return (
    <form onSubmit={submit} className="space-y-5" aria-label={`Dupliquer ${source.culture_name}`}>
      <p className="rounded-xl bg-surface-2/60 px-3.5 py-2.5 text-xs text-fg-muted">
        Succession de <strong className="text-fg">{source.culture_name}</strong> ({source.garden_name} · {source.planche_name}),
        {source.achat_plant ? ' plantée' : ' semée'} le <strong className="text-fg">{formatJourMois(source.date_semis, anneeRef)}</strong>.
      </p>

      <ChoixCulturePlanche ctx={ctx} cultureId={cultureId} plancheId={plancheId} onCulture={setCultureId} onPlanche={setPlancheId} />

      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-xs font-medium text-fg-muted">Décalage par rapport au semis d’origine</legend>
        <div className="flex flex-wrap items-center gap-2">
          {decalageInitial !== null && (
            <Button size="sm" variant={decalage === decalageInitial ? 'primary' : 'secondary'} onClick={() => appliquerDecalage(String(decalageInitial))}
              title="Durée de récolte de la culture : la succession prend le relais quand la précédente finit">
              Durée de récolte ({decalageInitial} j)
            </Button>
          )}
          {RACCOURCIS_SEMAINES.map(n => (
            <Button key={n} size="sm" variant={decalage === n * 7 ? 'primary' : 'secondary'} onClick={() => appliquerDecalage(String(n * 7))}>
              {n} semaine{n > 1 ? 's' : ''}
            </Button>
          ))}
          <label className="inline-flex items-center gap-1.5 text-xs text-fg-muted">
            <Input inputMode="numeric" className="h-9 w-20" value={decalageTxt} onChange={e => appliquerDecalage(e.target.value)} aria-label="Décalage en jours" />
            jours
          </label>
        </div>
        {decalageInitial === null && !decalageTxt && <p className="text-xs text-warning">Durée de récolte inconnue : choisissez un décalage.</p>}
        {decalageTxt !== '' && decalage === null && <p className="text-xs text-danger">Décalage illisible : un nombre entier de jours.</p>}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <Field label={achatPlant ? 'Date de plantation' : 'Date de semis'}>
          <Input type="date" className="h-11" value={dateSemis} onChange={e => setDateSemis(e.target.value)} required aria-label="Date de semis de la succession" />
        </Field>
        <Field label="Surface (m²)"
          hint={v.dates && surfaceM2 > 0 && !v.conflits.length ? `Il restera ${fmtM2(Math.max(0, v.plancheM2 - v.picAutres - surfaceM2))} m² libres au plus chargé.` : undefined}>
          <Input type="number" inputMode="decimal" className="h-11" min={0.5} step={0.5} value={surfaceM2} onChange={e => setSurfaceM2(+e.target.value)} />
        </Field>
        <div className="pb-3"><CaseAchatPlant checked={achatPlant} onChange={setAchatPlant} /></div>
      </div>

      <ChoixSaison ctx={ctx} dateRecolte={v.dates?.recolte ?? null} value={seasonId} onChange={setSeasonId} />
      {v.dates && <DatesPreview title="Dates de la succession" isos={v.dates} vivace={vivace} delaiNonConfirme={cat ? delaiAConfirmer(cat) : false} plantation={formatJourMois(v.dates.plantation, anneeRef)} recolte={fmtDate(v.dates.recolte, anneeRef)} fin={fmtDate(v.dates.fin, anneeRef)} />}
      <AvertissementSaisie projetId="projet:succession" conflits={v.conflits} plancheM2={v.plancheM2} surface={surfaceM2} libre={v.libre}
        semisSuggere={v.semisSuggere} dateSemis={dateSemis} onUseDate={setDateSemis} today={today} />
      <AlertePepiniere controle={controlePep} culture={cultureName} />

      <SurchargesProduction culture={cat} prixTxt={prixTxt} rendTxt={rendTxt} onPrix={setPrixTxt} onRend={setRendTxt}
        prix={prix} rendement={rendement} estimation={estimation} vivace={vivace} />

      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onClose}>Annuler</Button>
        <Button type="submit" loading={loading} disabled={!valide}>{v.conflits.length ? 'Créer la succession malgré le conflit' : 'Créer la succession'}</Button>
      </div>
    </form>
  )
}

// ─── Formulaire ajout de cultures sur une planche (multi-sélection) ─────
// On coche une ou plusieurs cultures du catalogue ; chacune reçoit sa
// surface et sa date (pré-remplies : surface libre restante, date tirée de
// la 1ère implantation possible). Les conflits avertissent sans bloquer,
// en comptant aussi les autres cultures cochées. Une seule écriture.
// seasonId vide = saison de l'année de la première récolte (016)
type Ligne = { cultureId: string; dateSemis: string; surface: number; achatPlant: boolean; seasonId: string; prixTxt: string; rendTxt: string }
const projetId = (cultureId: string) => `projet:${cultureId}`
const arrondiDemiM2 = (x: number) => Math.floor(x * 2) / 2

export function AddPlantingForm({ plancheId, ctx, onClose }: { plancheId: string; ctx: any; onClose: () => void }) {
  const [lignes, setLignes] = useState<Ligne[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const pepiniere = useControlePepiniere(ctx)

  const today: string = ctx.today
  const catalog: CultureCatalog[] = ctx.catalog || []
  const parId = new Map(catalog.map(c => [c.id, c]))
  const filtered = catalog.filter(c =>
    c.name.toLowerCase().includes(search.toLowerCase())
  ).sort((a, b) => a.name.localeCompare(b.name))
  const anneeRef = Number((today || '2000').slice(0, 4))
  const planche = infosPlanche(ctx, plancheId)

  const projetDe = (l: Ligne): Projet => {
    const c = parId.get(l.cultureId)
    return { id: projetId(l.cultureId), dateSemis: l.dateSemis, surface: l.surface, cultureName: c?.name || '', cycle: c ? cycleCulture(c) : null, achatPlant: l.achatPlant }
  }
  const occupationDe = (l: Ligne) => occupationProjet(ctx, projetDe(l))
  const verifier = (l: Ligne) => verifierOccupation(ctx, plancheId, projetDe(l),
    lignes.filter(x => x.cultureId !== l.cultureId).map(occupationDe).filter((x): x is PlantingOccupation => x !== null))

  const basculer = (c: CultureCatalog) => {
    if (lignes.some(l => l.cultureId === c.id)) { setLignes(prev => prev.filter(l => l.cultureId !== c.id)); return }
    const dateSemis = dateSuggeree(c, today)
    // Surface libre sur la période de cette culture, déduction faite des autres cultures cochées
    const brouillon: Ligne = { cultureId: c.id, dateSemis, surface: 1, achatPlant: false, seasonId: '', prixTxt: '', rendTxt: '' }
    const pic = verifierOccupation(ctx, plancheId, projetDe(brouillon),
      lignes.map(occupationDe).filter((x): x is PlantingOccupation => x !== null)).picAutres
    const libre = arrondiDemiM2(planche.plancheM2 - pic)
    setLignes(prev => [...prev, { ...brouillon, surface: libre >= 0.5 ? libre : 0.5 }])
  }
  const maj = (cultureId: string, m: Partial<Ligne>) => setLignes(prev => prev.map(l => l.cultureId === cultureId ? { ...l, ...m } : l))

  const valides = lignes.filter(l => estDateValide(l.dateSemis) && l.surface > 0
    && lirePrixPlantation(l.prixTxt).etat !== 'invalide' && lireRendementPlantation(l.rendTxt).etat !== 'invalide')
  const verifs = new Map(lignes.map(l => [l.cultureId, verifier(l)]))
  const enConflit = lignes.some(l => (verifs.get(l.cultureId)?.conflits.length ?? 0) > 0)
  const enPlace = planche.voisines.filter(p => { const per = periodeSure(p); return per ? per.fin >= today : false })
  const premiere = lignes[0] ? verifs.get(lignes[0].cultureId) : undefined
  // 015 : chaque culture cochée est contrôlée face à la capacité des tables (alerte seule)
  const controlesPep = new Map(lignes.map(l => [l.cultureId, pepiniere.controler({ culture_id: l.cultureId, date_semis: l.dateSemis, surface_m2: l.surface, achat_plant: l.achatPlant })]))

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!lignes.length || valides.length !== lignes.length) return
    setLoading(true)
    const n = await ctx.createPlantings(plancheId, lignes.map(l => ({
      culture_id: l.cultureId, date_semis: l.dateSemis, surface_m2: l.surface, achat_plant: l.achatPlant,
      prix_override: valeurSurcharge(lirePrixPlantation(l.prixTxt)), rendement_override: valeurSurcharge(lireRendementPlantation(l.rendTxt)),
      ...(l.seasonId ? { season_id: l.seasonId } : {}),
    })))
    setLoading(false)
    if (!n) return
    for (const l of lignes) pepiniere.avertir(controlesPep.get(l.cultureId) ?? null, parId.get(l.cultureId)?.name ?? '')
    const noms = lignes.map(l => parId.get(l.cultureId)?.name).filter(Boolean)
    toast.success(n > 1 ? `${n} cultures plantées` : `${noms[0]} planté`, {
      description: `${planche.plancheName}${n > 1 ? ` : ${noms.join(', ')}` : ''}${enConflit ? ', en conflit de surface sur la période' : ''}`,
    })
    onClose()
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <SurfaceGauge pic={premiere?.picAutres ?? 0} total={planche.plancheM2} periodeConnue={lignes.length === 1 && !!premiere?.dates} />
      {enPlace.length > 0 && (
        <p className="-mt-3 text-xs text-fg-muted">
          Prévu ou en place sur la planche (toutes saisons) : {enPlace.map(p => `${p.culture_name}${p.season_id !== ctx.activeSeason?.id && p.season_name ? ` (${p.season_name})` : ''} ${fmtM2(Number(p.surface_m2))} m², ${jusquA(p, anneeRef)}`).join(' · ')}
        </p>
      )}

      <fieldset>
        <legend className="mb-1.5 text-xs font-medium text-fg-muted">Cultures (cochez-en une ou plusieurs)</legend>
        <SearchInput value={search} onChange={setSearch} placeholder="Filtrer le catalogue…" label="Filtrer les cultures" />
        <div className="mt-2 max-h-48 overflow-y-auto rounded-xl border border-border p-1">
          {filtered.map(c => {
            const coche = lignes.some(l => l.cultureId === c.id)
            return (
              <label key={c.id}
                className={cn('flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors',
                  coche ? 'bg-primary-soft font-medium text-fg' : 'text-fg hover:bg-surface-2')}>
                <input type="checkbox" checked={coche} onChange={() => basculer(c)} className="h-4 w-4 accent-[rgb(var(--primary))]" aria-label={c.name} />
                <span className="flex-1 truncate">{c.name}</span>
                <CycleBadge cycle={c.cycle} masquerAnnuelle />
                <span className="num hidden text-xs text-fg-subtle sm:inline">{cycleDe(c) === 'annuelle' ? `${c.jours_cellule || 0} / ${c.jours_champ} / ${c.jours_recolte} j` : `floraison ${c.debut_floraison ?? 'à renseigner'}`}</span>
                <TypeBadge type={c.type} />
              </label>
            )
          })}
          {filtered.length === 0 && <p className="p-3 text-sm text-fg-muted">Aucune culture trouvée</p>}
        </div>
      </fieldset>

      {lignes.length > 0 && (
        <ul className="space-y-3" aria-label="Cultures à planter">
          {lignes.map(l => {
            const c = parId.get(l.cultureId)
            if (!c) return null
            const v = verifs.get(l.cultureId)!
            const vivace = cycleDe(c) === 'vivace'
            return (
              <li key={l.cultureId} className="space-y-3 rounded-xl border border-border p-3.5" aria-label={c.name}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-fg">{c.name}</span>
                  <CycleBadge cycle={c.cycle} masquerAnnuelle />
                  {floraisonARenseigner(c) && <Badge tone="amber">Floraison à renseigner</Badge>}
                  {delaiAConfirmer(c) && <Badge tone="amber">Délai avant 1re floraison à confirmer</Badge>}
                  {c.premiere_implantation && <span className="text-xs text-fg-subtle">implantation dès le {c.premiere_implantation}</span>}
                  {c.pincer && <Badge tone="amber">Pinçage</Badge>}
                  {c.filet && <Badge tone="violet">Filet</Badge>}
                  <Button variant="ghost" size="icon-sm" className="ml-auto" onClick={() => basculer(c)} aria-label={`Retirer ${c.name}`}><X className="h-4 w-4" /></Button>
                </div>
                <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                  <Field label={l.achatPlant ? 'Date de plantation' : 'Date de semis'}>
                    <Input type="date" className="h-11" value={l.dateSemis} aria-label={`${l.achatPlant ? 'Date de plantation' : 'Date de semis'} : ${c.name}`}
                      onChange={e => maj(l.cultureId, { dateSemis: e.target.value })} />
                  </Field>
                  <Field label="Surface (m²)"
                    hint={v.dates && l.surface > 0 && !v.conflits.length ? `Il restera ${fmtM2(Math.max(0, v.plancheM2 - v.picAutres - l.surface))} m² libres au plus chargé.` : undefined}>
                    <Input type="number" inputMode="decimal" className="h-11" min={0.5} step={0.5} value={l.surface} aria-label={`Surface (m²) : ${c.name}`}
                      onChange={e => maj(l.cultureId, { surface: +e.target.value })} />
                  </Field>
                  <div className="pb-3"><CaseAchatPlant checked={l.achatPlant} onChange={b => maj(l.cultureId, { achatPlant: b })} /></div>
                </div>
                <ChoixSaison ctx={ctx} dateRecolte={v.dates?.recolte ?? null} value={l.seasonId} onChange={id => maj(l.cultureId, { seasonId: id })} />
                {v.dates && <DatesPreview compact title="" isos={v.dates} vivace={vivace} delaiNonConfirme={delaiAConfirmer(c)} plantation={formatJourMois(v.dates.plantation, anneeRef)} recolte={fmtDate(v.dates.recolte, anneeRef)} fin={fmtDate(v.dates.fin, anneeRef)} />}
                <AvertissementSaisie projetId={projetId(l.cultureId)} conflits={v.conflits} plancheM2={v.plancheM2} surface={l.surface} libre={v.libre}
                  semisSuggere={v.semisSuggere} dateSemis={l.dateSemis} onUseDate={d => maj(l.cultureId, { dateSemis: d })} today={today} />
                <AlertePepiniere controle={controlesPep.get(l.cultureId) ?? null} culture={c.name} />
                {(() => {
                  const prix = lirePrixPlantation(l.prixTxt)
                  const rendement = lireRendementPlantation(l.rendTxt)
                  const specifique = l.prixTxt.trim() !== '' || l.rendTxt.trim() !== ''
                  return (
                    <details className="group" open={specifique || prix.etat === 'invalide' || rendement.etat === 'invalide' ? true : undefined}>
                      <summary className="cursor-pointer list-none text-xs font-medium text-fg-muted hover:text-fg [&::-webkit-details-marker]:hidden">
                        <span className="inline-flex items-center gap-1"><ArrowRight className="h-3 w-3 transition group-open:rotate-90" aria-hidden />Prix et rendement propres à cette plantation (facultatif)</span>
                      </summary>
                      <div className="mt-2">
                        <SurchargesProduction culture={c} nom={c.name} prixTxt={l.prixTxt} rendTxt={l.rendTxt}
                          onPrix={t => maj(l.cultureId, { prixTxt: t })} onRend={t => maj(l.cultureId, { rendTxt: t })}
                          prix={prix} rendement={rendement} vivace={vivace}
                          estimation={estimer(ctx, c, l.surface, l.achatPlant, cycleCulture(c).jr, prix, rendement)} />
                      </div>
                    </details>
                  )
                })()}
              </li>
            )
          })}
        </ul>
      )}

      <p className="text-xs text-fg-subtle">Chaque plantation est rattachée à la saison de l’année de sa première récolte, modifiable. Le calendrier se calcule à partir de la date saisie.</p>

      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onClose}>Annuler</Button>
        <Button type="submit" loading={loading} disabled={!lignes.length || valides.length !== lignes.length}>
          {lignes.length > 1 ? `Planter ${lignes.length} cultures` : 'Planter'}{enConflit ? ' malgré le conflit' : ''}
        </Button>
      </div>
    </form>
  )
}
