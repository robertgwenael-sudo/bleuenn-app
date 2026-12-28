import { test, expect, connexion, toast } from './fixtures'

// Retours de Marine (22/11/2026) : plusieurs cultures d'un coup sur une
// planche, anciennes plantations affichées autrement, vivaces en place.

test('ajouter plusieurs cultures d’un coup sur une planche', async ({ page }) => {
  await connexion(page, 'jardins')
  const planche = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Renommer la planche « PL 6 »' }) })
  await planche.getByRole('button', { name: 'Culture', exact: true }).click()

  const dlg = page.getByRole('dialog', { name: 'Ajouter des cultures' })
  await dlg.getByRole('checkbox', { name: 'Zinnia', exact: true }).check()
  await dlg.getByRole('checkbox', { name: 'Cosmos', exact: true }).check()

  // Une ligne par culture, date et surface pré-remplies
  const lignes = dlg.getByRole('list', { name: 'Cultures à planter' }).locator(':scope > li')
  await expect(lignes).toHaveCount(2)
  await expect(dlg.getByLabel('Date de semis : Zinnia')).not.toHaveValue('')
  await expect(dlg.getByLabel('Date de semis : Cosmos')).not.toHaveValue('')
  await dlg.getByLabel('Surface (m²) : Zinnia').fill('5')
  await dlg.getByLabel('Surface (m²) : Cosmos').fill('5')

  // Plant acheté : la date devient une date de plantation
  await lignes.filter({ hasText: 'Cosmos' }).getByRole('checkbox', { name: 'Plant acheté' }).check()
  await expect(dlg.getByLabel('Date de plantation : Cosmos')).toBeVisible()

  await dlg.getByRole('button', { name: /^Planter 2 cultures/ }).click()
  await expect(toast(page, '2 cultures plantées')).toBeVisible()
  await expect(dlg).toBeHidden()
})

test('bascule « Aussi l’an dernier » : anciennes plantations grisées, vivaces jamais anciennes', async ({ page }) => {
  await connexion(page, 'jardins')
  // Frises sur l'année civile de la saison active, pas sur les 12 mois à venir
  await expect(page.getByRole('combobox', { name: 'Période des frises' })).toHaveValue('2026')
  await expect(page.getByText(/^Frises de janvier 2026 à décembre 2026$/)).toBeVisible()
  // Le scénario « ancienne plantation » se joue sur les 12 mois à venir
  await page.getByRole('combobox', { name: 'Période des frises' }).selectOption('glissant')
  const bascule = page.getByRole('radiogroup', { name: 'Plantations affichées' })
  await expect(bascule.getByRole('radio', { name: 'Plantations de la période' })).toHaveAttribute('aria-checked', 'true')

  // Vivace plantée en 2025 : en place, jamais « ancienne »
  const achillee = page.getByRole('button', { name: /^Achillée .*vivace, jusqu’à l’arrachage/ })
  await expect(achillee).toBeVisible()
  await expect(page.getByRole('button', { name: /\(ancienne plantation\)/ })).toHaveCount(0)

  await bascule.getByRole('radio', { name: 'Aussi l’an dernier' }).click()
  await expect(page.getByRole('button', { name: /\(ancienne plantation\)/ }).first()).toBeVisible()
  await expect(achillee).toBeVisible()
  await expect(achillee).not.toHaveAccessibleName(/ancienne/)
})

test('vivace sans début de floraison : listée à part, jamais datée ; catalogue avec floraison et délai', async ({ page }) => {
  await connexion(page, 'jardins')
  const manque = page.getByRole('status', { name: 'Floraison à renseigner' })
  await expect(manque).toContainText('Rudbeckia')
  await expect(manque).toContainText('exclues du prévisionnel')

  await page.goto('/#catalogue')
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Catalogue des cultures' })).toBeVisible()
  await page.getByRole('radiogroup', { name: 'Filtrer par cycle' }).getByRole('radio', { name: 'Vivaces' }).click()
  const table = page.getByRole('main').locator('table')
  await expect(table.getByRole('row', { name: /Rudbeckia/ })).toContainText('floraison à renseigner')
  await expect(table.getByRole('row', { name: /Achillée/ })).toContainText('délai avant 1re floraison à confirmer')
  await table.getByRole('button', { name: /^Achillée/ }).click()
  const dlg = page.getByRole('dialog', { name: /Achillée/ })
  await expect(dlg.getByLabel('Début de floraison')).toHaveValue('15/06')
  await expect(dlg.getByLabel('Délai avant 1re floraison (jours)')).toHaveValue('')
  await expect(dlg.getByLabel('Jours au champ')).toHaveCount(0)
})
