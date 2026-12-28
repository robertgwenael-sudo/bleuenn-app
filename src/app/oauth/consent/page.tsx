// Écran de consentement OAuth (serveur OAuth 2.1 de Supabase Auth).
// Supabase y redirige avec `authorization_id` quand un client (Claude) demande
// l'accès au serveur MCP. Réglage Supabase : Authentication → OAuth Server →
// Authorization Path = /oauth/consent. Voir docs/mcp.md.
import type { Metadata } from 'next'
import { Consentement } from './Consentement'

export const metadata: Metadata = { title: 'Autoriser une application — Bleuenn', robots: { index: false } }

export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ authorization_id?: string | string[] }> }) {
  const brut = (await searchParams).authorization_id
  const authorizationId = Array.isArray(brut) ? brut[0] : brut
  return <Consentement authorizationId={authorizationId ?? null} />
}
