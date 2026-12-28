'use client'
import { useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, ArrowRight, Copy, CornerDownRight, Fence, Pencil, Plus, Trash2, X } from 'lucide-react'
import { getPlantingStatus } from '@/lib/types'
import type { PlantingFull, Garden, CultureCatalog } from '@/lib/types'
import {
  Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, Segmented, Select, StatusBadge, cn, useConfirm,
} from '@/components/ui'
import { AddPlantingForm, DuplicatePlantingForm, EditPlantingForm } from '@/components/plantings/PlantingForms'
import { EditerSurfaceDialog } from '@/components/plantings/EditerSurface'
import {
  AlerteConflits, LegendeFrise, OccupationFrise, calculables, conflitsPlanche, periodeSure,
} from '@/components/plantings/Occupation'
import {
  ajouterJours, ajouterMois, premiereRecolte, chevauche, cycleDe, delaiAConfirmer, estDateValide, floraisonARenseigner, estSansFin, fenetreMensuelle, formatJourMois, formatMois,
  phraseOccupation, segmentsOccupation, surchargesDe, surfaceOccupeeLe, surfacesFerme, surfacesJardin, type Intervalle,
} from '@/lib/domain'
import { CycleBadge } from '@/components/plantings/Cycle'
import { GrilleDisponibilite } from '@/components/plantings/GrilleDisponibilite'
import { useIntent } from '@/components/shell/ui-context'
import { photos } from '@/lib/images'

// ─── Formulaire ajout jardin ──────────────────────
function AddGardenForm({ ctx, onClose }: { ctx: any; onClose: () => void }) {
  const [name, setName] = useState('')
  const [m2, setM2] = useState(100)
  const [desc, setDesc] = useState('')
  const [loading, setLoading] = useState(false)
  const [tried, setTried] = useState(false)

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    setTried(true)
    if (!name) return
    setLoading(true)
    await ctx.createGarden(name, m2, desc)
    setLoading(false)
    toast.success(`Jardin « ${name} » créé`)
    onClose()
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Nom du jardin" error={tried && !name ? 'Donnez un nom au jardin.' : undefined}>
        <Input value={name} onChange={e => setName(e.target.value)} placeholder="Jardin A" autoFocus />
      </Field>
      <Field label="Surface (m²)">
        <Input type="number" inputMode="decimal" value={m2} onChange={e => setM2(+e.target.value)} />
      </Field>
      <Field label="Description">
        <Input value={desc} onChange={e => setDesc(e.target.value)} placeholder="Cultures principales, notes…" />
      </Field>
      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onClose}>Annuler</Button>
        <Button type="submit" loading={loading}>Créer le jardin</Button>
      </div>
    </form>
  )
}

// ─── Formulaire ajout planche + cultures ─────────
type PlancheCultureRow = { cultureId: string; surfaceM2: number; dateSemis: string }

function AddPlancheForm({ gardenId, ctx, onClose }: { gardenId: string; ctx: any; onClose: () => void }) {
  // Auto-numérotation PL
  const garden = (ctx.gardens || []).find((g: Garden) => g.id === gardenId)
  const existingPlanches = garden?.planches || []
  const nextNum = existingPlanches.length + 1
  const [num, setNum] = useState(nextNum)
  const [m2, setM2] = useState(10)
  const [cultures, setCultures] = useState<PlancheCultureRow[]>([])
  const [loading, setLoading] = useState(false)

  const catalog: CultureCatalog[] = ctx.catalog || []
  const plancheName = `PL ${num}`

  // Surface restante après les cultures ajoutées
  const usedM2 = cultures.reduce((s, c) => s + c.surfaceM2, 0)
  const availableM2 = Math.max(0, m2 - usedM2)

  const addCultureRow = () => {
    setCultures(prev => [...prev, { cultureId: '', surfaceM2: Math.min(1, availableM2), dateSemis: '' }])
  }

  const updateCultureRow = (idx: number, updates: Partial<PlancheCultureRow>) => {
    setCultures(prev => prev.map((c, i) => i === idx ? { ...c, ...updates } : c))
  }

  const removeCultureRow = (idx: number) => {
    setCultures(prev => prev.filter((_, i) => i !== idx))
  }

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    setLoading(true)
    // 1. Créer la planche
    const planche = await ctx.createPlanche(gardenId, plancheName, m2)
    let n = 0
    if (planche) {
      // 2. Créer les plantations associées, en une seule écriture (013)
      const lignes = cultures.filter(c => c.cultureId && estDateValide(c.dateSemis) && c.surfaceM2 > 0)
        .map(c => ({ culture_id: c.cultureId, date_semis: c.dateSemis, surface_m2: c.surfaceM2 }))
      n = lignes.length ? await ctx.createPlantings(planche.id, lignes) : 0
      toast.success(`${plancheName} créée`, { description: n ? `${n} culture${n > 1 ? 's' : ''} plantée${n > 1 ? 's' : ''}` : garden?.name })
    }
    setLoading(false)
    onClose()
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Numéro">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-fg-muted">PL</span>
            <Input type="number" inputMode="numeric" min={1} value={num} onChange={e => setNum(+e.target.value)} aria-label="Numéro de planche" />
          </div>
        </Field>
        <Field label="Surface (m²)">
          <Input type="number" inputMode="decimal" min={1} step={0.5} value={m2} onChange={e => setM2(+e.target.value)} />
        </Field>
      </div>

      <div className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm text-fg-muted">
        Planche <strong className="text-fg">{plancheName}</strong>, {m2} m²
        {cultures.length > 0 && <>, <span className="num">{usedM2}/{m2} m² attribués</span></>}
      </div>

      {/* Cultures associées */}
      {cultures.length > 0 && (
        <div className="space-y-3">
          {cultures.map((row, idx) => {
            const sel = catalog.find(c => c.id === row.cultureId)
            // Preview dates
            let preview = ''
            if (sel && estDateValide(row.dateSemis)) {
              const anneeRef = Number(String(ctx.today).slice(0, 4))
              const dp = ajouterJours(row.dateSemis, sel.jours_cellule || 0)
              const dr = premiereRecolte(sel, dp)
              preview = `Plantation ${formatJourMois(dp, anneeRef)}, ${dr ? `${cycleDe(sel) === 'vivace' ? '1re récolte' : 'récolte'} ${formatJourMois(dr, anneeRef)}` : 'floraison à renseigner au catalogue'}`
            }
            return (
              <div key={idx} className="space-y-3 rounded-xl border border-border p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-fg-muted">Culture {idx + 1}</span>
                  <Button variant="ghost" size="icon-sm" onClick={() => removeCultureRow(idx)} aria-label={`Retirer la culture ${idx + 1}`}><X className="h-4 w-4" /></Button>
                </div>
                <Select aria-label={`Culture ${idx + 1}`} value={row.cultureId} onChange={e => updateCultureRow(idx, { cultureId: e.target.value })}>
                  <option value="">Choisir une culture</option>
                  {catalog.map(c => (
                    <option key={c.id} value={c.id}>{c.name} ({c.type}{cycleDe(c) !== 'annuelle' ? `, ${cycleDe(c)}` : ''})</option>
                  ))}
                </Select>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Surface (m²)">
                    <Input type="number" inputMode="decimal" min={0.5} step={0.5} value={row.surfaceM2}
                      onChange={e => updateCultureRow(idx, { surfaceM2: +e.target.value })} />
                  </Field>
                  <Field label="Date de semis">
                    <Input type="date" value={row.dateSemis}
                      onChange={e => updateCultureRow(idx, { dateSemis: e.target.value })} />
                  </Field>
                </div>
                {preview && <p className="text-xs font-medium text-primary">{preview}</p>}
              </div>
            )
          })}
        </div>
      )}

      {/* Jauge surface */}
      {cultures.length > 0 && (
        <div>
          <div className="h-2 overflow-hidden rounded-full bg-surface-3">
            <div className={cn('h-full rounded-full transition-all', usedM2 > m2 ? 'bg-danger' : 'bg-primary')}
              style={{ width: `${Math.min(100, (usedM2 / m2) * 100)}%` }} />
          </div>
          {usedM2 > m2 && <p role="alert" className="mt-1.5 text-xs font-semibold text-danger">Dépassement ! {usedM2} m² attribués sur {m2} m²</p>}
        </div>
      )}

      <Button variant="secondary" className="w-full border-dashed" onClick={addCultureRow} disabled={availableM2 <= 0}>
        <Plus className="h-4 w-4" />Ajouter une culture à cette planche
      </Button>

      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onClose}>Annuler</Button>
        <Button type="submit" loading={loading} disabled={usedM2 > m2}>
          {cultures.length > 0 ? `Créer ${plancheName} + ${cultures.length} culture${cultures.length > 1 ? 's' : ''}` : `Créer ${plancheName}`}
        </Button>
      </div>
    </form>
  )
}

// ─── Nom éditable inline ──────────────────────────
function EditableName({ value, onSave, className, label }: { value: string; onSave: (v: string) => void; className?: string; label: string }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)

  if (!editing) {
    return (
      <button
        type="button"
        className={cn('group inline-flex items-center gap-1.5 rounded text-left hover:underline hover:decoration-dotted hover:underline-offset-4', className)}
        onClick={() => { setDraft(value); setEditing(true) }}
        title="Cliquer pour renommer"
        aria-label={`Renommer ${label} « ${value} »`}
      >
        {value}
        <Pencil className="h-3 w-3 shrink-0 text-fg-subtle opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
      </button>
    )
  }

  const save = () => {
    const trimmed = draft.trim()
    if (trimmed && trimmed !== value) { onSave(trimmed); toast.success(`Renommé en « ${trimmed} »`) }
    setEditing(false)
  }

  return (
    <input
      className="field-control !min-h-0 h-8 w-auto min-w-[100px] px-2 py-1 text-sm"
      aria-label={`Nouveau nom pour ${label}`}
      value={draft}
      onChange={e => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false) }}
      autoFocus
    />
  )
}

function UsageBar({ pct, className }: { pct: number; className?: string }) {
  return (
    <div className={cn('h-1.5 overflow-hidden rounded-full bg-surface-3', className)}>
      <div className={cn('h-full rounded-full transition-all', pct > 90 ? 'bg-danger' : 'bg-primary')} style={{ width: `${Math.min(100, pct)}%` }} />
    </div>
  )
}

// ─── Composant principal ──────────────────────────
export default function Gardens({ ctx }: { ctx: any }) {
  const confirm = useConfirm()
  const [modal, setModal] = useState<string | null>(null)
  // Modifier nom et surface d'un jardin ou d'une planche
  const [editJardin, setEditJardin] = useState<any | null>(null)
  const [editPlanche, setEditPlanche] = useState<{ pl: any; g: any; occupationMax: number } | null>(null)
  const [selectedGardenId, setSelectedGardenId] = useState('')
  const [selectedPlancheId, setSelectedPlancheId] = useState('')
  const [selectedPlanting, setSelectedPlanting] = useState<PlantingFull | null>(null)

  const gardens: Garden[] = ctx.gardens || []
  // Toutes les plantations de la ferme, toutes saisons : la planche est permanente
  // Toutes les plantations, y compris les vivaces sans début de floraison (013) : elles occupent la planche
  const farmPlantings: PlantingFull[] = ctx.farmPlantingsTout || ctx.farmPlantings || ctx.plantings || []
  const sansFloraison: PlantingFull[] = ctx.plantingsFloraisonManquante || []
  const activeSeasonId: string | undefined = ctx.activeSeason?.id
  const today: string = ctx.today
  // Frises sur une ANNÉE CIVILE (janvier à décembre), celle de la saison active par
  // défaut ; « 12 mois à venir » reste disponible. « Aussi l'an dernier » remonte
  // 12 mois de plus : les plantations terminées avant la période en petit et grisées.
  const anneeCourante = Number(today.slice(0, 4))
  const anneeSaison: number = Number(ctx.activeSeason?.year) || anneeCourante
  const annees: number[] = Array.from(new Set<number>([
    anneeCourante, anneeSaison,
    ...((ctx.seasons || []) as { year?: number }[]).map(x => Number(x.year)).filter(Number.isInteger),
  ])).sort((a, b) => a - b)
  const [periode, setPeriode] = useState<string>(String(anneeSaison))
  const [vue, setVue] = useState<'en-cours' | 'an-dernier'>('en-cours')
  const [affichage, setAffichage] = useState<'frises' | 'grille'>('frises')
  const aussiAnDernier = vue === 'an-dernier'
  const fenetreBase: Intervalle = periode === 'glissant'
    ? fenetreMensuelle(today, 12)
    : { debut: `${periode}-01-01`, fin: `${periode}-12-31` }
  const fenetre: Intervalle = aussiAnDernier
    ? { debut: ajouterMois(fenetreBase.debut, -12), fin: fenetreBase.fin }
    : fenetreBase
  /** Terminée avant la période affichée ; une vivace en place ne l'est jamais. */
  const ancienne = (p: PlantingFull) => { const per = periodeSure(p); return !!per && per.fin < fenetreBase.debut }
  const anneeRef = Number(today.slice(0, 4))
  // Surface cultivable = somme des planches ; la surface déclarée des jardins n'est qu'en regard
  const surfaces = surfacesFerme(gardens)
  const m2 = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 2 })

  const getPlanchePlantings = (plancheId: string) =>
    farmPlantings.filter(p => p.planche_id === plancheId)

  // Conflits de surface sur la période affichée, toutes planches
  const conflitsParPlanche = new Map<string, ReturnType<typeof conflitsPlanche>>()
  for (const g of gardens) for (const pl of (g.planches || [])) {
    const c = conflitsPlanche(pl, getPlanchePlantings(pl.id), fenetreBase)
    if (c.length) conflitsParPlanche.set(pl.id, c)
  }
  const nbPlanchesEnConflit = conflitsParPlanche.size

  useIntent('new-garden', () => setModal('garden'))

  const deleteGarden = async (g: Garden) => {
    const ok = await confirm({
      title: `Supprimer ${g.name} ?`,
      description: 'Le jardin, toutes ses planches et leurs plantations seront supprimés.',
      confirmLabel: 'Supprimer le jardin',
      destructive: true,
    })
    if (ok) { await ctx.deleteGarden(g.id); toast.success(`${g.name} supprimé`) }
  }
  const deletePlanche = async (pl: any, g: Garden) => {
    const ok = await confirm({
      title: 'Supprimer cette planche ?',
      description: `${pl.name} (${g.name}) et ses plantations seront supprimées.`,
      confirmLabel: 'Supprimer',
      destructive: true,
    })
    if (ok) { await ctx.deletePlanche(pl.id); toast.success(`${pl.name} supprimée`) }
  }

  /** Glisser-déposer sur la frise : décale la date de semis (toutes les dates suivent). */
  const decaler = async (p: PlantingFull, jours: number) => {
    const nouveauSemis = ajouterJours(p.date_semis, jours)
    const ok = await confirm({
      title: `Décaler ${p.culture_name} de ${jours > 0 ? '+' : ''}${jours} jour${Math.abs(jours) > 1 ? 's' : ''} ?`,
      description: `Semis : ${formatJourMois(p.date_semis, anneeCourante)} → ${formatJourMois(nouveauSemis, anneeCourante)}. `
        + (p.date_plantation ? `Plantation : ${formatJourMois(p.date_plantation, anneeCourante)} → ${formatJourMois(ajouterJours(p.date_plantation, jours), anneeCourante)}. ` : '')
        + 'Récolte et fin suivent. La saison de la plantation ne change pas.',
      confirmLabel: 'Décaler',
    })
    if (!ok) return
    if (await ctx.updatePlanting(p.id, { date_semis: nouveauSemis })) toast.success(`${p.culture_name} décalé de ${jours > 0 ? '+' : ''}${jours} j`)
  }

  const close = () => setModal(null)
  const selectedPlanche = gardens.flatMap(g => (g.planches || []).map((p: any) => ({ ...p, gardenName: g.name }))).find((p: any) => p.id === selectedPlancheId)
  const selectedGarden = gardens.find(g => g.id === selectedGardenId)

  return (
    <div>
      <PageHeader
        title="Jardins & planches"
        description={`${gardens.length} jardin${gardens.length > 1 ? 's' : ''}, ${m2(surfaces.planches_m2)} m² de planches${surfaces.jardins_m2 !== surfaces.planches_m2 ? ` (sur ${m2(surfaces.jardins_m2)} m² de jardins déclarés)` : ''} · occupation lue par dates, toutes saisons confondues`}
        image={photos.champCoucherSoleil}
        actions={<Button onClick={() => setModal('garden')}><Plus className="h-4 w-4" />Nouveau jardin</Button>}
      />

      {gardens.length > 0 && (
        <div className="mb-5 flex flex-col gap-3 rounded-card border border-border bg-surface px-4 py-3 shadow-card lg:flex-row lg:items-center">
          <p className="text-sm text-fg">
            <span className="font-semibold">Frises de {formatMois(fenetre.debut)} à {formatMois(fenetre.fin)}</span>
            <span className="text-fg-muted"> : les jardins et planches durent d’une saison à l’autre.</span>
          </p>
          <Select aria-label="Période des frises" value={periode} onChange={e => setPeriode(e.target.value)} className="lg:w-44">
            {annees.map(a => <option key={a} value={String(a)}>Année {a}</option>)}
            <option value="glissant">12 mois à venir</option>
          </Select>
          <Segmented label="Affichage" value={affichage} onChange={setAffichage} size="sm" className="lg:w-auto"
            options={[{ value: 'frises', label: 'Frises' }, { value: 'grille', label: 'Disponibilité par semaine' }]} />
          <Segmented label="Plantations affichées" value={vue} onChange={setVue} size="sm" className="lg:w-auto"
            options={[{ value: 'en-cours', label: 'Plantations de la période' }, { value: 'an-dernier', label: 'Aussi l’an dernier' }]} />
          <div className="lg:ml-auto"><LegendeFrise activeSeasonName={ctx.activeSeason?.name} anciennes={aussiAnDernier} /></div>
        </div>
      )}
      {sansFloraison.length > 0 && (
        <div role="status" aria-label="Floraison à renseigner" className="mb-5 flex items-start gap-2.5 rounded-card border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-fg">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <div>
            <p><strong className="text-warning">{sansFloraison.length} plantation{sansFloraison.length > 1 ? 's' : ''} sans dates de récolte : floraison à renseigner</strong> au catalogue. Elles occupent leur planche mais sont exclues du prévisionnel de CA et des disponibilités (jamais comptées à 0 €).</p>
            <p className="mt-0.5 text-xs text-fg-muted">{sansFloraison.map(p => `${p.culture_name} (${p.garden_name} · ${p.planche_name})`).join(', ')}</p>
          </div>
        </div>
      )}
      {nbPlanchesEnConflit > 0 && (
        <div role="alert" className="mb-5 flex items-start gap-2.5 rounded-card border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-fg">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />
          <p><strong className="text-danger">{nbPlanchesEnConflit} planche{nbPlanchesEnConflit > 1 ? 's' : ''} en conflit de surface</strong> sur la période affichée : la somme des cultures en place dépasse la surface de la planche. Le détail est indiqué sous chaque planche concernée.</p>
        </div>
      )}

      {gardens.length > 0 && affichage === 'grille' ? (
        <Card className="p-4"><GrilleDisponibilite gardens={gardens} plantings={farmPlantings} fenetre={fenetreBase} /></Card>
      ) : gardens.length === 0 ? (
        <Card>
          <EmptyState image={photos.champCoucherSoleil} title="Aucun jardin dans votre ferme"
            description="Un jardin regroupe des planches. Chaque planche reçoit une ou plusieurs cultures, en même temps ou en succession."
            action={<Button onClick={() => setModal('garden')}><Fence className="h-4 w-4" />Créer mon premier jardin</Button>} />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          {gardens.map(g => {
            const planches = g.planches || []
            const usedM2 = surfacesJardin(g).planches_m2
            return (
              <Card key={g.id} className="flex flex-col overflow-hidden">
                <div className="border-b border-border p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="font-serif text-xl">
                        <EditableName value={g.name} label="le jardin" onSave={v => ctx.updateGarden(g.id, { name: v })} />
                      </h2>
                      <p className="mt-0.5 text-sm text-fg-muted">{m2(usedM2)} m² de planches · {m2(Number(g.surface_m2))} m² déclarés{g.description ? `, ${g.description}` : ''}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button variant="ghost" size="icon-sm" onClick={() => setEditJardin(g)} aria-label={`Modifier ${g.name} (nom, surface)`}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon-sm" onClick={() => deleteGarden(g)} aria-label={`Supprimer ${g.name}`}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    <UsageBar pct={g.surface_m2 > 0 ? usedM2 / g.surface_m2 * 100 : 0} className="flex-1" />
                    <span className="num shrink-0 text-xs text-fg-muted">Planches : {m2(usedM2)} / {m2(Number(g.surface_m2))} m²</span>
                  </div>
                </div>

                {/* Planches */}
                <ul className="flex-1 divide-y divide-border">
                  {planches.map((pl: any) => {
                    const plPlantings = getPlanchePlantings(pl.id)
                    const calc = calculables(plPlantings)
                    const conflits = conflitsParPlanche.get(pl.id) || []
                    let phrase = 'Libre'
                    try { phrase = phraseOccupation({ surface_m2: Number(pl.surface_m2) }, calc, today) } catch { phrase = 'Occupation non calculable (dates incomplètes)' }
                    const occupeAujourdhui = surfaceOccupeeLe(calc, today)
                    const plPct = pl.surface_m2 > 0 ? (occupeAujourdhui / pl.surface_m2 * 100) : 0
                    // Pic d'occupation sur la période affichée (l'année par défaut)
                    let occupeMax = 0
                    try { occupeMax = segmentsOccupation(calc, fenetreBase).reduce((m, sg) => Math.max(m, sg.surface_occupee), 0) } catch { occupeMax = 0 }
                    const libellePeriode = periode === 'glissant' ? 'sur 12 mois' : `en ${periode}`
                    // Liste : ce qui occupe la planche dans la fenêtre, quelle que soit la saison.
                    // En cours : sans les plantations terminées ; l'an dernier : avec, en petit.
                    const visibles = plPlantings.filter(p => {
                      const per = periodeSure(p)
                      if (!aussiAnDernier && (!per || per.fin < fenetreBase.debut)) return false
                      if (p.season_id === activeSeasonId) return true
                      return per ? chevauche(per, fenetre) : false
                    })
                    const masquees = aussiAnDernier ? 0 : plPlantings.filter(p => ancienne(p) && chevauche(periodeSure(p)!, { debut: ajouterMois(fenetreBase.debut, -12), fin: fenetreBase.debut })).length
                    const friseVisibles = aussiAnDernier ? plPlantings : plPlantings.filter(p => !ancienne(p))
                    const sorted = [...visibles].sort((a, b) => a.date_semis.localeCompare(b.date_semis))

                    // Détecter les successions : une culture dont le semis démarre après la fin d'une précédente
                    const isSuccession = (p: PlantingFull, idx: number): PlantingFull | null => {
                      if (idx === 0) return null
                      for (let j = idx - 1; j >= 0; j--) {
                        const prev = sorted[j]
                        if (prev.date_fin && p.date_semis >= prev.date_fin) return prev
                      }
                      return null
                    }
                    const editer = (p: PlantingFull) => { setSelectedPlanting(p); setModal('editPlanting') }
                    const dupliquer = (p: PlantingFull) => { setSelectedPlanting(p); setModal('duplicatePlanting') }

                    return (
                      <li key={pl.id} className={cn('px-4 py-3 sm:px-5', conflits.length > 0 && 'bg-danger-soft/30')}>
                        <div className="flex items-center gap-2">
                          <EditableName value={pl.name} label="la planche" onSave={v => ctx.updatePlanche(pl.id, { name: v })} className="text-sm font-semibold text-fg" />
                          <span className="num text-xs text-fg-subtle" title="Occupé aujourd’hui / surface de la planche">en ce moment {Math.round(occupeAujourdhui * 100) / 100}/{pl.surface_m2} m²</span>
                          <span className={cn('num text-xs', occupeMax > pl.surface_m2 ? 'font-semibold text-danger' : 'text-fg-subtle')} title="Occupation maximale sur la période affichée / surface de la planche">· max {libellePeriode} {Math.round(occupeMax * 100) / 100}/{pl.surface_m2} m²</span>
                          <UsageBar pct={plPct} className="ml-1 hidden w-16 sm:block" />
                          {conflits.length > 0 && <Badge tone="red"><AlertTriangle className="h-3 w-3" aria-hidden />Conflit</Badge>}
                          <div className="ml-auto flex items-center gap-1">
                            <Button variant="secondary" size="sm" onClick={() => { setSelectedPlancheId(pl.id); setModal('planting') }}>
                              <Plus className="h-3.5 w-3.5" />Culture
                            </Button>
                            <Button variant="ghost" size="icon-sm" aria-label={`Modifier ${pl.name} (nom, surface)`}
                              onClick={() => {
                                const futurs = segmentsOccupation(calc).filter(sg => sg.fin >= today)
                                setEditPlanche({ pl, g, occupationMax: futurs.reduce((m, sg) => Math.max(m, sg.surface_occupee), 0) })
                              }}>
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon-sm" onClick={() => deletePlanche(pl, g)} aria-label={`Supprimer ${pl.name}`}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                        <p className={cn('mt-1 text-xs', phrase === 'Libre' ? 'font-medium text-primary' : 'text-fg-muted')}>{phrase}</p>
                        <AlerteConflits conflits={conflits} today={today} />
                        <OccupationFrise plantings={friseVisibles} planche={pl} fenetre={fenetre} today={today} ancienneAvant={fenetreBase.debut}
                          activeSeasonId={activeSeasonId} conflits={conflits} onSelect={editer} onDecaler={decaler} />
                        {masquees > 0 && sorted.length === 0 && (
                          <p className="mt-2 text-xs text-fg-subtle">{masquees} plantation{masquees > 1 ? 's' : ''} terminée{masquees > 1 ? 's' : ''} sur les 12 derniers mois (voir « Aussi l’an dernier »).</p>
                        )}
                        {sorted.length > 0 && (
                          <details className="group mt-2">
                            <summary className="cursor-pointer list-none text-xs font-medium text-fg-muted hover:text-fg [&::-webkit-details-marker]:hidden">
                              <span className="inline-flex items-center gap-1"><ArrowRight className="h-3 w-3 transition group-open:rotate-90" aria-hidden />{sorted.length} plantation{sorted.length > 1 ? 's' : ''}{masquees > 0 ? `, ${masquees} terminée${masquees > 1 ? 's' : ''} masquée${masquees > 1 ? 's' : ''}` : ''}</span>
                            </summary>
                          <ul className="mt-2 space-y-1">
                            {sorted.map((p: PlantingFull, idx: number) => {
                              const succession = isSuccession(p, idx)
                              const autre = p.season_id !== activeSeasonId
                              const vieille = ancienne(p)
                              const per = periodeSure(p)
                              // Vivace en place, ou bisannuelle sans floraison connue : pas de fin datée
                              const vivaceEnPlace = !!per && estSansFin(per.fin)
                              if (vieille) return (
                                <li key={p.id}>
                                  <button type="button" onClick={() => editer(p)} title="Ancienne plantation : cliquer pour la consulter"
                                    className="flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border border-dashed border-border px-2 py-1 text-left text-[0.7rem] text-fg-subtle opacity-80 transition hover:bg-surface-2 hover:opacity-100">
                                    <span className="font-medium">{p.culture_name}</span>
                                    <Badge tone="neutral">Ancienne</Badge>
                                    {p.season_name && <span>{p.season_name}</span>}
                                    <span className="num">{p.surface_m2} m²</span>
                                    <span className="num">{p.arrachee_le ? `arrachée le ${formatJourMois(p.arrachee_le, anneeRef)}` : `fin ${formatJourMois(per?.fin ?? p.date_fin, anneeRef)}`}</span>
                                  </button>
                                </li>
                              )
                              const surcharges = surchargesDe(p)
                              return (
                                <li key={p.id}>
                                  {succession && (
                                    <p className="flex items-center gap-1.5 px-2 py-0.5 text-[0.7rem] italic text-fg-subtle">
                                      <CornerDownRight className="h-3 w-3" aria-hidden />succession après {succession.culture_name}
                                    </p>
                                  )}
                                  <div className="flex items-stretch gap-1">
                                  <button
                                    type="button"
                                    className={cn('flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-2.5 py-2 text-left text-xs transition hover:border-border hover:bg-surface-2',
                                      autre ? 'border-violet/30 bg-violet-soft/40' : 'border-transparent bg-surface-2/70')}
                                    onClick={() => editer(p)}
                                    title="Cliquer pour modifier ou supprimer"
                                  >
                                    <span className="min-w-[7rem] text-sm font-medium text-fg">{p.culture_name}</span>
                                    <CycleBadge cycle={p.cycle} masquerAnnuelle />
                                    {p.achat_plant && <Badge tone="amber">Plant acheté</Badge>}
                                    {surcharges.prix && <Badge tone="blue">prix spécifique</Badge>}
                                    {surcharges.rendement && <Badge tone="blue">rendement spécifique</Badge>}
                                    {floraisonARenseigner(p) && <Badge tone="amber">Floraison à renseigner</Badge>}
                                    {delaiAConfirmer(p) && <Badge tone="amber">Délai avant 1re floraison à confirmer</Badge>}
                                    {autre && !vivaceEnPlace && <Badge tone="violet">{p.season_name || 'Autre saison'}</Badge>}
                                    <span className="num text-fg-muted">{p.surface_m2} m²</span>
                                    <span className="num flex items-center gap-1 text-fg-muted">
                                      <span title={p.achat_plant ? 'Plantation (plant acheté)' : 'Entrée cellule'}>{p.achat_plant ? 'Plantation' : 'Semis'} {formatJourMois(p.date_semis, anneeRef)}</span>
                                      <ArrowRight className="h-3 w-3 text-fg-subtle" aria-hidden />
                                      {vivaceEnPlace
                                        ? <span title="Reste en place jusqu’à l’arrachage">{p.date_recolte
                                            ? `en place, fleurit ${cycleDe(p) === 'vivace' ? 'chaque année ' : ''}vers le ${formatJourMois(p.date_recolte)}`
                                            : 'en place, pas de dates de récolte'}</span>
                                        : <span title="Dernier jour en place : la planche se libère le lendemain">{p.arrachee_le ? 'arrachée le' : 'fin'} {formatJourMois(per?.fin ?? p.date_fin, anneeRef)}</span>}
                                    </span>
                                    <span className="ml-auto"><StatusBadge status={getPlantingStatus(p)} /></span>
                                  </button>
                                  {cycleDe(p) !== 'vivace' && (
                                    <Button variant="ghost" size="icon-sm" className="self-center" onClick={() => dupliquer(p)}
                                      title="Dupliquer (succession)" aria-label={`Dupliquer ${p.culture_name} (${pl.name}, semis ${formatJourMois(p.date_semis, anneeRef)})`}>
                                      <Copy className="h-3.5 w-3.5" />
                                    </Button>
                                  )}
                                  </div>
                                </li>
                              )
                            })}
                          </ul>
                          </details>
                        )}
                      </li>
                    )
                  })}
                </ul>

                <div className="border-t border-border p-3 sm:px-5">
                  <Button variant="ghost" className="w-full" onClick={() => { setSelectedGardenId(g.id); setModal('planche') }}>
                    <Plus className="h-4 w-4" />Ajouter une planche
                  </Button>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {/* Modales */}
      <Dialog open={modal === 'garden'} onOpenChange={o => !o && close()} title="Nouveau jardin" description="Une parcelle qui regroupera vos planches.">
        <AddGardenForm ctx={ctx} onClose={close} />
      </Dialog>
      <Dialog open={modal === 'planche'} onOpenChange={o => !o && close()} title="Nouvelle planche" description={selectedGarden?.name}>
        <AddPlancheForm key={selectedGardenId} gardenId={selectedGardenId} ctx={ctx} onClose={close} />
      </Dialog>
      <Dialog open={modal === 'planting'} onOpenChange={o => !o && close()} size="lg" title="Ajouter des cultures"
        description={selectedPlanche ? `${selectedPlanche.gardenName} · ${selectedPlanche.name}` : undefined}>
        <AddPlantingForm key={selectedPlancheId} plancheId={selectedPlancheId} ctx={ctx} onClose={close} />
      </Dialog>
      <Dialog open={modal === 'editPlanting'} onOpenChange={o => !o && close()} size="lg"
        title={selectedPlanting ? `Modifier ${selectedPlanting.culture_name}` : 'Modifier'}>
        {selectedPlanting && (
          <EditPlantingForm key={selectedPlanting.id} planting={selectedPlanting} ctx={ctx} onClose={close} onDupliquer={() => setModal('duplicatePlanting')} />
        )}
      </Dialog>
      <Dialog open={modal === 'duplicatePlanting'} onOpenChange={o => !o && close()} size="lg"
        title={selectedPlanting ? `Dupliquer ${selectedPlanting.culture_name}` : 'Dupliquer'}
        description="Succession : même culture, même planche, semis décalé.">
        {selectedPlanting && (
          <DuplicatePlantingForm key={`dup-${selectedPlanting.id}`} source={selectedPlanting} ctx={ctx} onClose={close} />
        )}
      </Dialog>

      {editJardin && (
        <EditerSurfaceDialog open onOpenChange={o => !o && setEditJardin(null)} type="jardin"
          initial={{ name: editJardin.name, surface_m2: Number(editJardin.surface_m2), description: editJardin.description }}
          contexte={{ sommePlanches: (editJardin.planches || []).reduce((t: number, p: any) => t + Number(p.surface_m2), 0) }}
          onSave={async v => { await ctx.updateGarden(editJardin.id, v); toast.success('Jardin mis à jour') }} />
      )}
      {editPlanche && (
        <EditerSurfaceDialog open onOpenChange={o => !o && setEditPlanche(null)} type="planche"
          initial={{ name: editPlanche.pl.name, surface_m2: Number(editPlanche.pl.surface_m2) }}
          contexte={{
            surfaceJardin: Number(editPlanche.g.surface_m2),
            autresPlanches: (editPlanche.g.planches || []).filter((p: any) => p.id !== editPlanche.pl.id).reduce((t: number, p: any) => t + Number(p.surface_m2), 0),
            occupationMax: editPlanche.occupationMax,
          }}
          onSave={async v => { await ctx.updatePlanche(editPlanche.pl.id, { name: v.name, surface_m2: v.surface_m2 }); toast.success('Planche mise à jour') }} />
      )}
    </div>
  )
}
