// Serveur MCP de bout en bout, en mode démo : le vrai point /api/mcp de Next
// (transport Streamable HTTP), appelé par le client officiel du SDK MCP.
// En mode démo, pas d'OAuth : le faux client en mémoire est connecté avec le
// compte de démonstration. Le parcours OAuth réel ne se vérifie qu'en ligne.
import { test, expect } from '@playwright/test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

const PORT = Number(process.env.E2E_PORT || 3217)
const URL_MCP = new URL(`http://localhost:${PORT}/api/mcp`)

test.describe('serveur MCP (mode démo)', () => {
  test.skip(({ isMobile }) => !!isMobile, 'indépendant de l’écran')

  test('tools/list puis lecture du plan et des saisons', async () => {
    const client = new Client({ name: 'test-e2e-bleuenn', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(URL_MCP))
    try {
      const { tools } = await client.listTools()
      expect(tools.map(t => t.name).sort()).toEqual([
        'arracher_vivace', 'controle_coherence', 'creer_plantation', 'disponibilite_surfaces', 'dupliquer_plantation',
        'lire_catalogue', 'lire_plan', 'lire_ventes', 'lister_saisons', 'modifier_culture_catalog', 'modifier_plantation',
        'rattacher_plantations_saison', 'supprimer_plantation',
      ])
      const lirePlan = tools.find(t => t.name === 'lire_plan')!
      expect(lirePlan.annotations?.readOnlyHint).toBe(true)
      expect(Object.keys((lirePlan.inputSchema as { properties: object }).properties)).toEqual(['saison', 'jardin', 'planche', 'culture'])

      const saisons = await client.callTool({ name: 'lister_saisons', arguments: {} })
      expect(saisons.isError).toBeFalsy()
      const texteSaisons = (saisons.content as { type: string; text: string }[])[0].text
      expect(texteSaisons).toMatch(/Ferme : Les Jardins de Bleuenn/)
      expect(texteSaisons).toMatch(/- 2026 · saison active/)

      const plan = await client.callTool({ name: 'lire_plan', arguments: { jardin: 'Serre' } })
      expect(plan.isError).toBeFalsy()
      const textePlan = (plan.content as { type: string; text: string }[])[0].text
      expect(textePlan).toMatch(/^Plan de la saison 2026, filtré par jardin « Serre » : \d+ plantations\./)
      expect(textePlan).toMatch(/Anémone · Serre froide \/ PL \d/)

      // Entrée invalide : refusée proprement, sans planter le serveur
      const invalide = await client.callTool({ name: 'disponibilite_surfaces', arguments: { debut: '2026-01-01' } })
      expect(invalide.isError).toBe(true)
    } finally {
      await client.close()
    }
  })

  test('métadonnées OAuth de la ressource protégée publiées', async ({ request }) => {
    const r = await request.get('/.well-known/oauth-protected-resource/api/mcp')
    expect(r.status()).toBe(200)
    const corps = await r.json()
    expect(corps.resource).toBe(`http://localhost:${PORT}/api/mcp`)
    expect(corps.authorization_servers).toHaveLength(1)
    expect(corps.authorization_servers[0]).toMatch(/\/auth\/v1$/)
  })
})
