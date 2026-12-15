const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require('playwright-core');

const baseURL = process.env.STOCKGUARD_BASE_URL || 'http://127.0.0.1:8080';
const executablePath = process.env.CHROMIUM_PATH || '/usr/bin/chromium';
const managerPassword = process.env.STOCK_MANAGER_PASSWORD;
const operatorPassword = process.env.STOCK_OPERATOR_PASSWORD;
const capture = process.env.STOCKGUARD_SCREENSHOTS;
if (!managerPassword || !operatorPassword) throw new Error('Provide both test passwords');
const sku = 'QA-' + Date.now();

async function login(page, name, password) {
  await page.goto(baseURL);
  await page.getByLabel('Identifiant').fill(name);
  await page.getByLabel('Mot de passe').fill(password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.getByRole('heading', { name: 'Tableau de bord' }).waitFor();
}
async function logout(page) {
  await page.getByRole('button', { name: 'Déconnexion' }).click();
  await page.getByRole('heading', { name: 'Connexion' }).waitFor();
}
async function stock(page, expected) {
  const row = page.getByRole('row').filter({ hasText: sku });
  await row.getByRole('cell', { name: String(expected), exact: true }).waitFor();
  return row;
}
(async () => {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1365, height: 920 }, locale: 'fr-FR' });
    page.on('pageerror', e => errors.push(e.message));
    await login(page, 'manager', managerPassword);
    await page.getByLabel('Référence (SKU)').fill(sku);
    await page.getByLabel('Nom du produit').fill('Lampe atelier');
    await page.getByLabel('Stock initial').fill('1');
    await page.getByRole('button', { name: 'Créer le produit' }).click();
    await stock(page, 1);
    if (capture) {
      await fs.mkdir(capture, { recursive: true });
      await page.screenshot({ path: capture + '/01-catalogue.png', fullPage: true });
    }
    await logout(page);
    await login(page, 'operator', operatorPassword);
    assert.equal(await page.getByRole('button', { name: 'Créer le produit' }).count(), 0);
    await (await stock(page, 1)).getByRole('button', { name: 'Réserver' }).click();
    await page.getByRole('button', { name: 'Confirmer la réservation' }).click();
    await stock(page, 0);
    await page.getByRole('button', { name: 'Réservations', exact: true }).click();
    const reservation = page.getByRole('row').filter({ hasText: sku });
    await reservation.getByText('En attente', { exact: true }).waitFor();
    if (capture) await page.screenshot({ path: capture + '/02-reservations.png', fullPage: true });
    await reservation.getByRole('button', { name: 'Annuler' }).click();
    await reservation.getByText('Annulée', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Catalogue', exact: true }).click();
    await stock(page, 1);
    await page.getByRole('button', { name: 'Mouvements', exact: true }).click();
    await page.getByRole('row').filter({ hasText: sku }).first().waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Mobile canvas must not overflow');
    if (capture) await page.screenshot({ path: capture + '/03-mobile.png', fullPage: true });
    await logout(page);
    assert.deepEqual(errors, [], 'Browser errors');
    console.log('OK: manager → produit → opérateur → réserve → stock 0 → annule → stock 1 → historique → mobile → logout');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
