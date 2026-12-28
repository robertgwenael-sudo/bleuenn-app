'use client'
// Consentement OAuth : connexion si besoin, puis « Autoriser » / « Refuser ».
// Tout passe par supabase.auth.oauth (supabase-js) avec la session de
// l'utilisatrice : Supabase Auth émet ensuite le code d'autorisation.
import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, AlertTriangle, Loader2, ShieldCheck } from 'lucide-react'
import { createClient, IS_DEMO } from '@/lib/supabase'
import { AuthLayout } from '@/components/AuthLayout'
import { Button, Field, Input } from '@/components/ui'

const supabase = createClient()

interface Details {
  authorization_id: string
  redirect_uri: string
  client: { name?: string | null; client_name?: string | null; uri?: string | null; client_uri?: string | null }
  user: { email: string }
  scope: string
}

type Etat =
  | { etape: 'chargement' }
  | { etape: 'connexion' }
  | { etape: 'consentement'; details: Details }
  | { etape: 'redirection' }
  | { etape: 'erreur'; message: string }

/** Hôte de l'URL de retour, affiché en clair (exigence de la spécification MCP). */
function hote(uri: string): string {
  try { return new URL(uri).host } catch { return uri }
}
function estBoucleLocale(uri: string): boolean {
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(uri).hostname) } catch { return false }
}

export function Consentement({ authorizationId }: { authorizationId: string | null }) {
  const [etat, setEtat] = useState<Etat>({ etape: 'chargement' })
  const [email, setEmail] = useState('')
  const [motDePasse, setMotDePasse] = useState('')
  const [erreurConnexion, setErreurConnexion] = useState('')
  const [occupe, setOccupe] = useState(false)

  const charger = useCallback(async () => {
    if (!authorizationId) return setEtat({ etape: 'erreur', message: 'Lien d’autorisation incomplet (authorization_id manquant). Relancez la connexion depuis Claude.' })
    if (IS_DEMO) return setEtat({ etape: 'erreur', message: 'Le consentement OAuth n’existe pas en mode démo.' })
    const { data: u, error: eu } = await supabase.auth.getUser()
    if (eu && eu.name !== 'AuthSessionMissingError') console.error('Session :', eu)
    if (!u?.user) return setEtat({ etape: 'connexion' })
    const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId)
    if (error || !data) {
      console.error('Demande d’autorisation :', error)
      return setEtat({ etape: 'erreur', message: error?.message || 'Demande d’autorisation introuvable ou expirée. Relancez la connexion depuis Claude.' })
    }
    // Déjà autorisée : Supabase renvoie directement l'URL de retour
    if (!('authorization_id' in data)) {
      setEtat({ etape: 'redirection' })
      window.location.assign(data.redirect_url)
      return
    }
    setEtat({ etape: 'consentement', details: data as unknown as Details })
  }, [authorizationId])

  useEffect(() => { void charger() }, [charger])

  const seConnecter = async (e: React.FormEvent) => {
    e.preventDefault()
    setErreurConnexion('')
    setOccupe(true)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: motDePasse })
    setOccupe(false)
    if (error) return setErreurConnexion(error.message)
    setEtat({ etape: 'chargement' })
    await charger()
  }

  const decider = async (autoriser: boolean) => {
    if (!authorizationId) return
    setOccupe(true)
    const res = autoriser
      ? await supabase.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true })
    setOccupe(false)
    if (res.error || !res.data) {
      console.error('Décision OAuth :', res.error)
      return setEtat({ etape: 'erreur', message: res.error?.message || 'Réponse vide du serveur d’autorisation.' })
    }
    setEtat({ etape: 'redirection' })
    window.location.assign(res.data.redirect_url)
  }

  return (
    <AuthLayout quote={<>Votre ferme,<br />avec les mêmes droits partout.</>}>
      <h1 className="text-[2rem] leading-tight">Autoriser une application</h1>

      {etat.etape === 'chargement' || etat.etape === 'redirection' ? (
        <p role="status" className="mt-6 flex items-center gap-2 text-sm text-fg-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          {etat.etape === 'chargement' ? 'Lecture de la demande…' : 'Retour vers l’application…'}
        </p>
      ) : etat.etape === 'erreur' ? (
        <p role="alert" className="mt-6 flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-3 text-sm text-danger">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{etat.message}
        </p>
      ) : etat.etape === 'connexion' ? (
        <>
          <p className="mt-2 text-sm text-fg-muted">Connectez-vous à Bleuenn pour voir la demande d’accès.</p>
          <form onSubmit={seConnecter} className="mt-7 space-y-5">
            <Field label="Adresse e-mail">
              <Input className="h-11" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required />
            </Field>
            <Field label="Mot de passe">
              <Input className="h-11" type="password" autoComplete="current-password" value={motDePasse} onChange={e => setMotDePasse(e.target.value)} required />
            </Field>
            {erreurConnexion && (
              <p role="alert" className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2.5 text-sm text-danger">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{erreurConnexion}
              </p>
            )}
            <Button type="submit" size="lg" className="w-full" loading={occupe}>Se connecter</Button>
          </form>
        </>
      ) : (
        <DemandeAcces details={etat.details} occupe={occupe} onDecision={decider} />
      )}
    </AuthLayout>
  )
}

function DemandeAcces({ details, occupe, onDecision }: { details: Details; occupe: boolean; onDecision: (autoriser: boolean) => void }) {
  const nom = details.client.name || details.client.client_name || 'Application sans nom'
  const boucle = estBoucleLocale(details.redirect_uri)
  return (
    <div className="mt-6 space-y-5 text-sm">
      <p>
        <strong>{nom}</strong> demande à accéder à Bleuenn en votre nom
        (<span className="text-fg-muted">{details.user.email}</span>).
      </p>
      <div className="rounded-lg border border-border bg-surface-2 px-3 py-3">
        <p className="flex items-center gap-2 font-medium"><ShieldCheck className="h-4 w-4" aria-hidden />Ce que l’application pourra faire</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-fg-muted">
          <li>lire et modifier le plan de culture, les plantations et le catalogue ;</li>
          <li>lire les saisons, les surfaces et les ventes ;</li>
          <li>avec exactement vos droits dans Bleuenn, ni plus ni moins.</li>
        </ul>
      </div>
      <p className="text-fg-muted">
        Retour vers : <strong className="text-fg">{hote(details.redirect_uri)}</strong>
        {details.scope?.trim() ? <> · portées demandées : {details.scope}</> : null}
      </p>
      {boucle && (
        <p role="note" className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2.5 text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Retour vers cet ordinateur (adresse locale) : n’autorisez que si vous venez de lancer la connexion vous-même, par exemple depuis Claude Code.
        </p>
      )}
      <div className="flex gap-3">
        <Button size="lg" className="flex-1" loading={occupe} onClick={() => onDecision(true)}>Autoriser</Button>
        <Button size="lg" variant="secondary" className="flex-1" disabled={occupe} onClick={() => onDecision(false)}>Refuser</Button>
      </div>
      <p className="text-xs text-fg-subtle">Vous pourrez retirer cet accès plus tard (voir la documentation du connecteur).</p>
    </div>
  )
}
