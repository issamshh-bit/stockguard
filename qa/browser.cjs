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
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Voir les mouvements de '+sku, exact: true }) });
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
    const secondSku = sku + '-DENSE';
    await page.getByLabel('Référence (SKU)').fill(secondSku);
    await page.getByLabel('Nom du produit').fill('Étagère haute');
    await page.getByLabel('Stock initial').fill('6');
    await page.getByRole('button', { name: 'Créer le produit' }).click();
    const search = page.getByRole('searchbox', { name: 'Rechercher un produit' });
    const low = page.getByRole('checkbox', { name: 'Stock faible' });
    const firstItem = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Voir les mouvements de '+sku, exact: true }) });
    const secondItem = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Voir les mouvements de '+secondSku, exact: true }) });
    await secondItem.waitFor();
    await search.fill('  ETAGERE  ');
    await secondItem.waitFor();
    assert.equal(await firstItem.count(), 0, 'Search ignores case, spaces and accents');
    await low.check();
    await page.getByText('Aucun produit ne correspond aux filtres.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Effacer les filtres' }).click();
    await firstItem.waitFor();
    await secondItem.waitFor();
    await low.check();
    assert.equal(await secondItem.count(), 0, 'Six units are outside the low-stock filter');
    await search.fill(sku.toLowerCase());
    await firstItem.waitFor();
    await page.getByRole('button', { name: 'Effacer les filtres' }).click();
    if (capture) {
      await fs.mkdir(capture, { recursive: true });
      await page.screenshot({ path: capture + '/01-catalogue.png', fullPage: true });
    }
    await logout(page);
    await login(page, 'operator', operatorPassword);
    assert.equal(await page.getByRole('button', { name: 'Créer le produit' }).count(), 0);
    await page.getByRole('checkbox', { name: 'Stock faible' }).check();
    await (await stock(page, 1)).getByRole('button', { name: 'Réserver' }).click();
    await page.getByRole('button', { name: 'Confirmer la réservation' }).click();
    await stock(page, 0);
    await page.getByRole('button', { name: 'Réservations', exact: true }).click();
    const reservation = page.getByRole('row').filter({ has: page.getByRole('cell', { name: sku, exact: true }) });
    await reservation.getByText('En attente', { exact: true }).waitFor();
    if (capture) await page.screenshot({ path: capture + '/02-reservations.png', fullPage: true });
    await reservation.getByRole('button', { name: 'Annuler' }).click();
    await reservation.getByText('Annulée', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Catalogue', exact: true }).click();
    await stock(page, 1);
    const [historyResponse] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/api/movements?productId=') && r.ok()),
      page.getByRole('button', { name: 'Voir les mouvements de '+sku, exact: true }).click(),
    ]);
    const movements = await historyResponse.json();
    assert.ok(movements.length >= 3 && movements.every(m => m.sku === sku), 'API returns only the selected product');
    assert.ok(movements.some(m => m.type === 'RESERVED') && movements.some(m => m.type === 'CANCELLED'), 'Stock reservation and restoration are both recorded');
    await page.getByRole('heading', { name: 'Historique des mouvements', exact: true }).waitFor();
    await page.getByRole('cell', { name: 'Réservation', exact: true }).waitFor();
    await page.getByRole('cell', { name: 'Annulée', exact: true }).waitFor();
    assert.equal(await page.getByRole('cell', { name: secondSku, exact: true }).count(),0);
    await page.getByRole('button', { name: 'Tous les mouvements', exact: true }).click();
    await page.getByRole('cell', { name: secondSku, exact: true }).waitFor();
    await page.getByLabel('Filtrer par produit').selectOption({label:secondSku+' · Étagère haute'});
    await page.getByRole('cell', { name: secondSku, exact: true }).waitFor();
    assert.equal(await page.getByRole('cell', { name: sku, exact: true }).count(),0);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Mobile canvas must not overflow');
    if (capture) await page.screenshot({ path: capture + '/03-mobile.png', fullPage: true });
    await logout(page);
    assert.deepEqual(errors, [], 'Browser errors');
    console.log('OK: manager → produit → opérateur → réserve → stock 0 → annule → stock 1 → historique → mobile → logout');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
