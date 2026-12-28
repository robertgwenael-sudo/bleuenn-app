// Authentification du serveur MCP : vérification du jeton Supabase, client
// porteur du jeton de l'utilisatrice (RLS), découverte OAuth (RFC 9728),
// réponse 401 qui déclenche la connexion dans Claude.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Code sans commentaires ni chaînes (même règle que garde-fou.test.ts). */
function codeSeul(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
    .replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''")
}

const appels: { url: string; cle: string; options: any }[] = []
let reponseClaims: { data: any; error: any } = { data: null, error: null }

vi.mock('@supabase/supabase-js', () => ({
  createClient: (url: string, cle: string, options: any) => {
    appels.push({ url, cle, options })
    return { auth: { getClaims: async () => reponseClaims } }
  },
}))

const ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://abcd.supabase.co/',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'cle-publique',
} as unknown as NodeJS.ProcessEnv

beforeEach(() => { appels.length = 0 })

describe('vérification du jeton', () => {
  it('sans jeton : aucun appel, pas d’identité', async () => {
    const { verifierJetonSupabase } = await import('./auth')
    expect(await verifierJetonSupabase(undefined, ENV)).toBeUndefined()
    expect(appels).toHaveLength(0)
  })

  it('jeton refusé par Supabase Auth : pas d’identité', async () => {
    const { verifierJetonSupabase } = await import('./auth')
    reponseClaims = { data: null, error: { message: 'invalid JWT: unable to parse or verify signature' } }
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await verifierJetonSupabase('jeton-falsifie', ENV)).toBeUndefined()
  })

  it('la clé anon (rôle anon) ou un compte anonyme ne passent pas', async () => {
    const { verifierJetonSupabase } = await import('./auth')
    reponseClaims = { data: { claims: { role: 'anon', aud: 'authenticated' } }, error: null }
    expect(await verifierJetonSupabase('cle-anon', ENV)).toBeUndefined()
    reponseClaims = { data: { claims: { sub: 'u1', role: 'authenticated', aud: 'authenticated', is_anonymous: true } }, error: null }
    expect(await verifierJetonSupabase('anonyme', ENV)).toBeUndefined()
  })

  it('jeton OAuth de Supabase : identité, client OAuth et expiration', async () => {
    const { verifierJetonSupabase } = await import('./auth')
    reponseClaims = {
      data: { claims: { sub: 'u1', role: 'authenticated', aud: 'authenticated', exp: 2_000_000_000, email: 'marine@exemple.fr', client_id: 'client-claude' } },
      error: null,
    }
    const a = await verifierJetonSupabase('jeton-oauth', ENV)
    expect(a).toEqual({
      token: 'jeton-oauth', clientId: 'client-claude', scopes: [], expiresAt: 2_000_000_000,
      extra: { userId: 'u1', email: 'marine@exemple.fr' },
    })
    expect(appels[0].url).toBe('https://abcd.supabase.co')
    expect(appels[0].cle).toBe('cle-publique')
  })
})

describe('client de l’utilisatrice', () => {
  it('porte SON jeton (RLS) avec la clé publique, sans session persistée', async () => {
    const { clientUtilisateur } = await import('./auth')
    clientUtilisateur('jeton-de-marine', ENV)
    expect(appels[0].cle).toBe('cle-publique')
    expect(appels[0].options.global.headers.Authorization).toBe('Bearer jeton-de-marine')
    expect(appels[0].options.auth.persistSession).toBe(false)
  })

  it('aucune clé service_role dans le serveur MCP', () => {
    const dossiers = [__dirname, join(__dirname, '../../app/api/mcp'), join(__dirname, '../../app/.well-known'), join(__dirname, '../../app/oauth')]
    const fichiers = (d: string): string[] => readdirSync(d).flatMap(n => {
      const p = join(d, n)
      return statSync(p).isDirectory() ? fichiers(p) : /\.tsx?$/.test(n) && !/\.test\.ts$/.test(n) ? [p] : []
    })
    const tous = dossiers.flatMap(fichiers)
    expect(tous.length).toBeGreaterThan(8)
    for (const f of tous) {
      const code = codeSeul(readFileSync(f, 'utf8'))
      expect(code, f).not.toMatch(/service_?role|SERVICE_ROLE|SUPABASE_SECRET|sb_secret/i)
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/process\.env\.(SUPABASE_SERVICE|SERVICE_ROLE)/)
    }
  })
})

describe('découverte OAuth et 401', () => {
  it('émetteur Supabase Auth et URL de ressource exacte', async () => {
    const { emetteurOAuth, urlRessource } = await import('./auth')
    expect(emetteurOAuth(ENV)).toBe('https://abcd.supabase.co/auth/v1')
    expect(emetteurOAuth({ ...ENV, MCP_AUTH_ISSUER: 'https://abcd.supabase.co/auth/v1/' } as NodeJS.ProcessEnv)).toBe('https://abcd.supabase.co/auth/v1')
    expect(urlRessource('https://bleuenn-app.vercel.app/')).toBe('https://bleuenn-app.vercel.app/api/mcp')
  })

  it('métadonnées RFC 9728 : resource = URL du connecteur, serveur d’autorisation = Supabase', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abcd.supabase.co')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'cle-publique')
    vi.stubEnv('NEXT_PUBLIC_DEMO', '0')
    const { routeMetadonnees } = await import('./route')
    const req = new Request('http://localhost:3000/.well-known/oauth-protected-resource/api/mcp', {
      headers: { 'x-forwarded-host': 'bleuenn-app.vercel.app', 'x-forwarded-proto': 'https' },
    })
    const r = routeMetadonnees(req)
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({
      resource: 'https://bleuenn-app.vercel.app/api/mcp',
      authorization_servers: ['https://abcd.supabase.co/auth/v1'],
      resource_name: 'Bleuenn',
      bearer_methods_supported: ['header'],
    })
    vi.unstubAllEnvs()
  })

  it('sans jeton valable : 401 avec WWW-Authenticate pointant les métadonnées', async () => {
    const { gestionnaireMcp } = await import('./serveur')
    const fabrique = vi.fn()
    const h = gestionnaireMcp(fabrique, async () => undefined)
    const r = await h(new Request('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'x-forwarded-host': 'bleuenn-app.vercel.app', 'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    }))
    expect(r.status).toBe(401)
    expect(r.headers.get('www-authenticate')).toContain('resource_metadata="https://bleuenn-app.vercel.app/.well-known/oauth-protected-resource/api/mcp"')
    expect(fabrique).not.toHaveBeenCalled()
  })
})
