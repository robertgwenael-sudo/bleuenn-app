// Saisie du plan : dupliquer une plantation (succession), changer sa culture,
// prix et rendement propres à une plantation (prix_override, rendement_override).
import { test, expect, connexion, toast, type Page } from './fixtures'

/** Déplie les listes de plantations sous chaque planche. */
async function deplierPlantations(page: Page) {
  const resumes = page.locator('summary').filter({ hasText: /\d+ plantations?/ })
  await expect(resumes.first()).toBeVisible()
  const n = await resumes.count()
  for (let i = 0; i < n; i++) await resumes.nth(i).click()
}

const plus = (iso: string, jours: number) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + jours)
  return d.toISOString().slice(0, 10)
}

test('dupliquer une plantation avec un décalage de 2 semaines', async ({ page }) => {
  await connexion(page, 'jardins')
  await deplierPlantations(page)
  await page.getByRole('button', { name: /^Dupliquer Cosmos/ }).first().click()
  const dlg = page.getByRole('dialog', { name: /^Dupliquer Cosmos/ })
  await expect(dlg.getByRole('button', { name: /Durée de récolte \(\d+ j\)/ })).toBeVisible()

  // Décalage nul : date d'origine ; puis 2 semaines plus tard
  await dlg.getByLabel('Décalage en jours').fill('0')
  const origine = await dlg.getByLabel('Date de semis de la succession').inputValue()
  await dlg.getByRole('button', { name: '2 semaines' }).click()
  await expect(dlg.getByLabel('Décalage en jours')).toHaveValue('14')
  await expect(dlg.getByLabel('Date de semis de la succession')).toHaveValue(plus(origine, 14))
  // Même culture et même planche par défaut, saison proposée
  await expect(dlg.getByLabel('Culture de la plantation').locator('option:checked')).toHaveText('Cosmos')
  await expect(dlg.getByLabel('Saison de la plantation')).toBeVisible()

  await dlg.getByRole('button', { name: /^Créer la succession/ }).click()
  await expect(toast(page, 'Cosmos dupliqué')).toBeVisible()
  await expect(dlg).toBeHidden()
})

test('changer la culture d’une plantation', async ({ page }) => {
  await connexion(page, 'jardins')
  await deplierPlantations(page)
  await page.getByRole('button', { name: /^Cosmos/ }).first().click()
  const dlg = page.getByRole('dialog', { name: 'Modifier Cosmos' })
  await dlg.getByLabel('Culture de la plantation').selectOption({ label: 'Zinnia' })
  await expect(dlg.getByText('Dates recalculées')).toBeVisible()
  await dlg.getByRole('button', { name: /^Enregistrer/ }).click()
  await expect(toast(page, 'Zinnia mis à jour')).toBeVisible()
  await expect(dlg).toBeHidden()
})

test('prix spécifique : le revenu estimé change, badge dans la liste', async ({ page }) => {
  await connexion(page, 'jardins')
  await deplierPlantations(page)
  await expect(page.getByText('prix spécifique')).toHaveCount(0)
  await page.getByRole('button', { name: /^Cosmos/ }).first().click()
  const dlg = page.getByRole('dialog', { name: 'Modifier Cosmos' })
  const revenu = dlg.getByRole('status', { name: 'Revenu estimé' })
  await expect(revenu).toContainText('€')
  const avant = await revenu.textContent()

  const prix = dlg.getByLabel('Prix par tige pour cette plantation')
  await prix.fill('abc')
  await expect(dlg.getByText('Prix illisible')).toBeVisible()
  await expect(dlg.getByRole('button', { name: /^Enregistrer/ })).toBeDisabled()
  await prix.fill('2,50')
  await expect(revenu).toContainText('€')
  await expect(revenu).not.toHaveText(avant ?? '')

  await dlg.getByRole('button', { name: /^Enregistrer/ }).click()
  await expect(toast(page, 'Cosmos mis à jour')).toBeVisible()
  await expect(page.getByText('prix spécifique').first()).toBeVisible()

  // Rouvert : prix pré-rempli ; vidé, retour au catalogue
  await page.getByRole('button', { name: /^Cosmos.*prix spécifique/ }).first().click()
  const dlg2 = page.getByRole('dialog', { name: 'Modifier Cosmos' })
  await expect(dlg2.getByLabel('Prix par tige pour cette plantation')).toHaveValue('2,5')
  await dlg2.getByLabel('Prix par tige pour cette plantation').fill('')
  await dlg2.getByRole('button', { name: /^Enregistrer/ }).click()
  await expect(toast(page, 'Cosmos mis à jour').first()).toBeVisible()
  await expect(page.getByText('prix spécifique')).toHaveCount(0)
})
