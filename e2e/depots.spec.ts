import { readFileSync } from 'node:fs'
import { test, expect, connexion, toast } from './fixtures'

// Espèces de la démo (018) : quatre fins de marché, les deux premières (212,50 + 184,00)
// déposées le 26/10 pour 396,50 et rapprochées du relevé ; restent à déposer
// Plougastel 07/11 (143,20) et Landerneau 14/11 (230,00) ; 60 € laissés en caisse le 14/11.

test('espèces : où sont-elles, dépôt avec écart, apport repris dans le fond proposé, suppression', async ({ page }) => {
  await connexion(page, 'caisse')
  await page.getByRole('tab', { name: 'Espèces' }).click()

  await expect(page.getByTestId('especes-caisse')).toHaveText(/60,00\s€/)
  await expect(page.getByTestId('especes-a-deposer')).toHaveText(/373,20\s€/)
  await expect(page.getByTestId('especes-depose')).toHaveText(/396,50\s€/)
  const aDeposer = page.getByRole('list', { name: 'Retraits à déposer' })
  await expect(aDeposer.getByRole('listitem')).toHaveCount(2)
  await expect(aDeposer.getByRole('listitem').first()).toContainText('Marché de Plougastel')

  // Le dépôt rapproché du relevé ne se supprime pas
  const ancien = page.getByRole('listitem', { name: 'Dépôt du lundi 26 octobre' })
  await expect(ancien).toContainText('Rapproché du relevé')
  await expect(ancien).toContainText('Compte juste')
  await expect(ancien.getByRole('button', { name: /^Supprimer le dépôt/ })).toBeDisabled()

  // Dépôt : tous les retraits cochés par défaut ; on garde Plougastel seul, déposé 145 € → 1,80 € en plus
  await page.getByRole('button', { name: /^Déposer en banque · 373,20/ }).click()
  const dialogue = page.getByRole('dialog', { name: 'Déposer en banque' })
  await expect(dialogue.getByLabel('Date du dépôt')).toHaveValue('2026-11-22')
  await expect(dialogue.getByRole('textbox', { name: 'Montant déposé' })).toHaveValue('373,20')
  await expect(dialogue.getByTestId('ecart-depot')).toHaveText('Compte juste')
  await dialogue.getByRole('checkbox', { name: /Marché de Landerneau/ }).uncheck()
  await expect(dialogue.getByRole('textbox', { name: 'Montant déposé' })).toHaveValue('143,20')
  await dialogue.getByRole('textbox', { name: 'Montant déposé' }).fill('145')
  await expect(dialogue.getByTestId('ecart-depot')).toHaveText(/Déposé en plus 1,80\s€/)
  await dialogue.getByRole('textbox', { name: 'Notes' }).fill('Bordereau 0043')
  await dialogue.getByRole('button', { name: /^Enregistrer le dépôt/ }).click()
  await expect(toast(page, 'Dépôt enregistré')).toBeVisible()
  await expect(page.getByTestId('especes-a-deposer')).toHaveText(/230,00\s€/)
  await expect(page.getByTestId('especes-depose')).toHaveText(/541,50\s€/)
  const depot = page.getByRole('listitem', { name: 'Dépôt du dimanche 22 novembre' })
  await expect(depot).toContainText(/Déposé en plus 1,80\s€/)
  await expect(depot).toContainText('Bordereau 0043')

  // Apport de monnaie : la caisse passe à 80 €
  await page.getByRole('button', { name: 'Apport ou sortie de caisse' }).click()
  const mvt = page.getByRole('dialog', { name: 'Apport ou sortie de caisse' })
  await mvt.getByRole('textbox', { name: 'Montant' }).fill('20')
  await mvt.getByRole('textbox', { name: 'Libellé' }).fill('Pièces de 2 €')
  await mvt.getByRole('button', { name: 'Enregistrer le mouvement' }).click()
  await expect(toast(page, 'Mouvement enregistré')).toBeVisible()
  await expect(page.getByTestId('especes-caisse')).toHaveText(/80,00\s€/)
  await expect(page.getByRole('listitem', { name: 'Apport au fond de caisse du dimanche 22 novembre' })).toContainText('Pièces de 2 €')

  // Export du registre des espèces
  const [telechargement] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export (CSV)' }).click(),
  ])
  const csv = readFileSync(await telechargement.path(), 'utf8')
  expect(csv).toContain('22/11/2026;Dépôt en banque;')
  expect(csv).toContain('Pièces de 2 €')

  // Fin de marché suivante : fond au départ proposé = 60 laissés + 20 apportés
  await page.getByRole('tab', { name: 'Fin de marché' }).click()
  const form = page.getByRole('form', { name: 'Nouvelle fin de marché' })
  await form.getByRole('combobox', { name: 'Lieu' }).fill('Marché de Landerneau')
  await expect(form.getByRole('textbox', { name: 'Fond au départ' })).toHaveValue('80,00')
  await expect(form.getByTestId('rappel-fond')).toContainText(/Fond au départ proposé : 80,00\s€/)
  await expect(form.getByTestId('rappel-fond')).toContainText('apport du dimanche 22 novembre')

  // La fin de marché déposée ne se modifie plus côté comptage
  await page.getByRole('button', { name: /^Modifier la fin de marché du samedi 7 novembre/ }).click()
  await expect(page.getByRole('textbox', { name: 'Espèces comptées à la fin' })).toBeDisabled()
  await expect(page.getByText(/Retrait déposé en banque le dimanche 22 novembre/)).toBeVisible()

  // Suppression du dépôt, avec confirmation : Plougastel redevient à déposer
  await page.getByRole('tab', { name: 'Espèces' }).click()
  await depot.getByRole('button', { name: /^Supprimer le dépôt/ }).click()
  const confirmation = page.getByRole('dialog')
  await expect(confirmation).toContainText('redevient « à déposer »')
  await confirmation.getByRole('button', { name: 'Supprimer', exact: true }).click()
  await expect(toast(page, 'Dépôt supprimé')).toBeVisible()
  await expect(page.getByTestId('especes-a-deposer')).toHaveText(/373,20\s€/)
})
