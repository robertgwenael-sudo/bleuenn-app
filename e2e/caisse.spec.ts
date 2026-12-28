import { readFileSync } from 'node:fs'
import { test, expect, connexion, titre, toast } from './fixtures'

// Ferme de démo assujettie (taux de paramétrage 10 % et 20 %, farm_vat_rates).
// Fins de marché d'exemple : la dernière à Landerneau (14/11) a laissé 60 € de fond.

test('fin de marché : saisie avec écart, modification, vente créée, export, suppression', async ({ page }) => {
  await connexion(page, 'caisse')
  await expect(titre(page)).toHaveText('Fin de marché')
  const form = page.getByRole('form', { name: 'Nouvelle fin de marché' })

  // Date du jour à Paris par défaut ; lieu choisi : le fond laissé la dernière fois est repris
  await expect(form.getByLabel('Date')).toHaveValue('2026-11-22')
  await form.getByRole('combobox', { name: 'Lieu' }).fill('Marché de Landerneau')
  await expect(form.getByRole('textbox', { name: 'Fond au départ' })).toHaveValue('60,00')
  await expect(form.getByText('Laissé le samedi 14 novembre')).toBeVisible()

  // Encaissé TTC par moyen de paiement, total en direct
  await form.getByRole('textbox', { name: 'Espèces', exact: true }).fill('120')
  await form.getByRole('textbox', { name: 'Wero', exact: true }).fill('85,40')
  await form.getByRole('textbox', { name: 'Chèque', exact: true }).fill('30')
  await form.getByRole('textbox', { name: 'Autre', exact: true }).fill('15')
  await form.getByRole('textbox', { name: 'Libellé de « Autre »' }).fill('Bon cadeau')
  await expect(form.getByTestId('total-ttc')).toHaveText(/250,40\s€/)

  // TVA : 40 € de compositions à 20 %, le reste à 10 % ; TVA déduite du TTC
  await form.getByRole('textbox', { name: /^Dont compositions et bouquets \(20 %\)/ }).fill('40')
  const tva = form.getByLabel('HT et TVA')
  await expect(tva).toContainText(/Fleur non travaillée 10 % : TVA\s*19,13\s€/)
  await expect(tva).toContainText(/Fleur travaillée 20 % : TVA\s*6,67\s€/)
  await expect(tva).toContainText(/Total TVA\s*25,80\s€/)
  await expect(tva).toContainText(/Total HT\s*224,60\s€/)

  // Fond de caisse : 60 + 120 attendus, 178,50 comptés → manque 1,50
  await form.getByRole('textbox', { name: 'Espèces comptées à la fin' }).fill('178,50')
  await expect(form.getByText(/Espèces attendues.*180,00\s€/)).toBeVisible()
  await expect(form.getByTestId('ecart-caisse')).toHaveText(/Manque 1,50\s€/)
  await expect(form.getByRole('textbox', { name: 'Fond laissé pour la prochaine fois' })).toHaveValue('60,00')
  await expect(form.getByTestId('retrait')).toHaveText(/118,50\s€/)

  await form.getByRole('button', { name: /^Enregistrer la fin de marché · 250,40/ }).click()
  await expect(toast(page, 'Fin de marché enregistrée')).toBeVisible()

  // Historique du mois : la nouvelle fin de marché, écart en couleur ; totaux du mois par moyen
  const item = page.getByRole('listitem', { name: /Fin de marché du dimanche 22 novembre, Marché de Landerneau/ })
  await expect(item).toContainText(/250,40\s€/)
  await expect(item).toContainText(/Manque 1,50\s€/)
  await expect(item).toContainText('Bon cadeau')
  // Espèces du mois : 143,20 (07/11) + 238,00 (14/11) + 120,00
  await expect(page.getByTestId('totaux-mois')).toContainText(/Espèces\s*501,20\s€/)
  // Formulaire vidé, prêt pour le marché suivant
  await expect(form.getByTestId('total-ttc')).toHaveText(/0,00\s€/)

  // Modification : les espèces recomptées, la caisse est juste
  await item.getByRole('button', { name: /^Modifier/ }).click()
  const edition = page.getByRole('form', { name: /^Modifier la fin de marché du dimanche 22 novembre/ })
  await expect(edition.getByRole('textbox', { name: 'Wero', exact: true })).toHaveValue('85,40')
  await expect(edition.getByRole('textbox', { name: /^Dont compositions/ })).toHaveValue('40,00')
  await edition.getByRole('textbox', { name: 'Espèces comptées à la fin' }).fill('180')
  await expect(edition.getByTestId('ecart-caisse')).toHaveText('Caisse juste')
  await edition.getByRole('button', { name: /^Enregistrer les modifications/ }).click()
  await expect(toast(page, 'Fin de marché modifiée')).toBeVisible()
  await expect(item).toContainText('Caisse juste')

  // Export CSV du journal de caisse du mois
  const [telechargement] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Journal de caisse du mois (CSV)' }).click(),
  ])
  expect(telechargement.suggestedFilename()).toBe('bleuenn-journal-de-caisse-2026-11-01_2026-11-30.csv')
  const csv = readFileSync(await telechargement.path(), 'utf8')
  expect(csv.startsWith('\uFEFFDate;Lieu;Canal;Espèces (€);Wero (€);Chèque (€);Autre (€);Libellé autre;Total TTC (€);Total HT (€);HT 10 % (€);TVA 10 % (€);HT 20 % (€);TVA 20 % (€);Total TVA (€);')).toBe(true)
  expect(csv).toContain('22/11/2026;Marché de Landerneau;Marché;120,00;85,40;30,00;15,00;Bon cadeau;250,40;224,60;191,27;19,13;33,33;6,67;25,80;60,00;180,00;0,00;60,00;120,00;\r\n')

  // La vente correspondante compte partout : écran Ventes (HT)
  await page.getByRole('button', { name: 'Ventes détaillées' }).click()
  await expect(titre(page)).toHaveText('Ventes')
  const ligne = page.getByRole('row').filter({ hasText: 'Marché de Landerneau' }).filter({ hasText: '224,60' })
  await expect(ligne).toHaveCount(1)
  await expect(ligne.getByRole('button', { name: /^Supprimer la vente/ })).toHaveCount(0)

  // Écran Exports : le journal de caisse de l'année compte cette fin de marché
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: 'Exports', exact: true }).click()
  await expect(page.locator('[data-export="journal-de-caisse"]')).toContainText('5 fins de marché')

  // Suppression avec confirmation
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: 'Fin de marché', exact: true }).click()
  await page.getByRole('button', { name: /^Supprimer la fin de marché du dimanche 22 novembre/ }).click()
  const dialogue = page.getByRole('dialog')
  await expect(dialogue).toContainText('La vente correspondante est supprimée aussi')
  await dialogue.getByRole('button', { name: 'Supprimer', exact: true }).click()
  await expect(toast(page, 'Fin de marché supprimée')).toBeVisible()
  await expect(page.getByRole('listitem', { name: /Fin de marché du dimanche 22 novembre/ })).toHaveCount(0)
})

test('fin de marché : refus sans lieu ni encaissement, ventes en espèces déduites du comptage', async ({ page }) => {
  await connexion(page, 'caisse')
  const form = page.getByRole('form', { name: 'Nouvelle fin de marché' })
  await form.getByRole('button', { name: /^Enregistrer la fin de marché/ }).click()
  await expect(form.getByText('Lieu requis')).toBeVisible()
  await expect(form.getByText('Saisissez au moins un encaissement')).toBeVisible()

  // Une seule caisse : le fond vient de la dernière fin de marché, quel que soit le lieu
  await form.getByRole('combobox', { name: 'Lieu' }).fill('Marché de Merville')
  await expect(form.getByText('Laissé le samedi 14 novembre (Marché de Landerneau)')).toBeVisible()
  await form.getByRole('textbox', { name: 'Fond au départ' }).fill('50')
  await form.getByRole('textbox', { name: 'Wero', exact: true }).fill('42')
  await form.getByRole('textbox', { name: 'Espèces comptées à la fin' }).fill('212,30')
  await form.getByRole('button', { name: 'Ventes en espèces non notées : les déduire du comptage' }).click()
  await expect(form.getByRole('textbox', { name: 'Espèces', exact: true })).toHaveValue('162,30')
  await expect(form.getByTestId('ecart-caisse')).toHaveText('Caisse juste')
  await expect(form.getByTestId('total-ttc')).toHaveText(/204,30\s€/)
  // Fond laissé plus grand que les espèces comptées : refusé
  await form.getByRole('textbox', { name: 'Fond laissé pour la prochaine fois' }).fill('300')
  await form.getByRole('button', { name: /^Enregistrer la fin de marché/ }).click()
  await expect(form.getByText('Plus que les espèces comptées')).toBeVisible()
  await form.getByRole('textbox', { name: 'Fond laissé pour la prochaine fois' }).fill('40')
  await form.getByRole('button', { name: /^Enregistrer la fin de marché/ }).click()
  await expect(toast(page, 'Fin de marché enregistrée')).toBeVisible()
  // Le lieu rejoint la liste des lieux connus, et son fond sera repris
  await form.getByRole('combobox', { name: 'Lieu' }).fill('Marché de Merville')
  await expect(form.getByRole('textbox', { name: 'Fond au départ' })).toHaveValue('40,00')
})
