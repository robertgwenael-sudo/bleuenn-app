import { test, expect, connexion, toast } from './fixtures'

test('modifier la surface d’un jardin et d’une planche', async ({ page }) => {
  await connexion(page, 'jardins')

  // Jardin : nom, surface et description
  await page.getByRole('button', { name: /^Modifier Jardin du Haut/ }).click()
  const dlg = page.getByRole('dialog', { name: 'Modifier le jardin' })
  await dlg.getByLabel('Surface (m²)').fill('250,5')
  await dlg.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(toast(page, 'Jardin mis à jour')).toBeVisible()
  await expect(page.getByText(/250,5 m²|250\.5 m²/).first()).toBeVisible()

  // Planche : surface invalide refusée, puis surface réduite avec avertissement non bloquant
  await page.getByRole('button', { name: /^Modifier PL 1 \(nom, surface\)/ }).first().click()
  const dp = page.getByRole('dialog', { name: 'Modifier la planche' })
  await dp.getByLabel('Surface (m²)').fill('abc')
  await expect(dp.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  await dp.getByLabel('Surface (m²)').fill('14')
  await dp.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(toast(page, 'Planche mise à jour')).toBeVisible()
})

test('disponibilité par semaine : une ligne par planche, m² libres par semaine', async ({ page }) => {
  await connexion(page, 'jardins')
  await page.getByRole('radiogroup', { name: 'Affichage' }).getByRole('radio', { name: 'Disponibilité par semaine' }).click()
  const grille = page.getByRole('region', { name: 'Disponibilité des surfaces par semaine' })
  await expect(grille).toBeVisible()
  await expect(grille.getByRole('columnheader', { name: /S1$/ }).first()).toBeVisible()
  await expect(page.getByText(/Aucun dépassement sur la période|en dépassement/)).toBeVisible()
  // Indicateur : m² occupés puis % occupé
  const ind = page.getByRole('radiogroup', { name: 'Indicateur' })
  await ind.getByRole('radio', { name: 'm² occupés' }).click()
  await expect(page.getByText(/^m² occupés par planche/)).toBeVisible()
  await ind.getByRole('radio', { name: '% occupé' }).click()
  await expect(page.getByText(/^% occupé par planche/)).toBeVisible()
})
