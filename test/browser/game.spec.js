const { test, expect } = require('@playwright/test');

async function login(page, request, quality = '2d') {
  const name = 'web' + Math.random().toString(36).slice(2, 11);
  const response = await request.post('/api/register', { data: { username: name, email: `${name}@test.co`, password: 'secret123' } });
  expect(response.ok()).toBeTruthy(); const account = await response.json();
  await page.addInitScript(({ token, quality }) => { localStorage.setItem('baron_token', JSON.stringify(token)); localStorage.setItem('baron_graphics', JSON.stringify(quality)); }, { token: account.token, quality });
  await page.goto('/'); await expect(page.locator('#home')).toBeVisible();
  return account;
}
async function bots(page) {
  await page.locator('#showBotsBtn').click();
  await page.locator('#botCountSeg button').first().click();
  await page.locator('#botsForm button[type=submit]').click();
  await expect(page.locator('#game')).toBeVisible();
  await expect(page.locator('.sq')).toHaveCount(40);
  await expect(page.locator('#countdown')).toBeHidden({ timeout: 10000 });
}
test('2D tahta, tapu ve oyun kontrolleri kullanılabilir', async ({ page, request }, testInfo) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await login(page, request); await bots(page);
  await expect(page.locator('#game')).toHaveClass(/g2d/);
  await expect(page.locator('#gl3d')).toBeHidden();
  const deed = page.locator('.sq[data-idx="1"]'); await deed.click();
  await expect(page.locator('#modal')).toBeVisible(); await expect(page.locator('#modalBody')).toContainText('Sinop');
  await page.locator('[data-close]').click();
  await expect(page.locator('#actions button').first()).toBeVisible({ timeout: 25000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  expect(errors).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('2d-board.png'), animations: 'disabled', timeout: 15000 });
});
test('mağazadan alınan görünüm yenilemeden sonra masada kullanılır', async ({ page, request }, info) => {
  const account = await login(page, request);
  const shop = () => page.locator('[data-shop]:visible').click();
  await shop();
  await expect(page.getByRole('heading', { name: 'Mağaza', exact: true })).toBeVisible();
  await expect(page.locator('#home')).toBeHidden();
  await expect(page.locator('.shop-item')).toHaveCount(10);
  await page.locator('.shop-collection').click();
  await expect(page.locator('.shop-empty')).toBeVisible();
  await page.locator('.shop-collection').click();
  await page.screenshot({ path: info.outputPath('shop.png'), animations: 'disabled', timeout: 15000 });
  await page.locator('[data-confirm-buy="kale"]').click();
  await page.locator('[data-buy="kale"]').click();
  await expect(page.locator('.shop-wallet')).toContainText('350');
  await page.locator('[data-equip="kale"]').click();
  await expect(page.locator('[data-equip="kale"]')).toBeDisabled();
  await page.locator('[data-shop-tab="plate"]').click();
  await expect(page.locator('[data-product="mermer"] .shop-plate-preview')).toContainText(account.user.name);
  await page.locator('[data-confirm-buy="mermer"]').click();
  await page.locator('[data-buy="mermer"]').click();
  await expect(page.locator('.shop-wallet')).toContainText('50');
  await page.locator('[data-equip="mermer"]').click();
  await expect(page.locator('[data-equip="mermer"]')).toBeDisabled();
  await page.locator('.shop-collection').click();
  await expect(page.locator('.shop-item')).toHaveCount(1);
  await page.locator('.shop-back').click();
  await expect(page.locator('#home')).toBeVisible();
  await expect(page.locator('#shopScreen')).toBeHidden();
  await page.reload();
  await expect(page.locator('#home')).toBeVisible();
  await bots(page);
  const card = page.locator('#playerList li').filter({ hasText: account.user.name });
  await expect(card.locator('.token-chip')).toContainText('♜');
  await expect(card).toHaveAttribute('data-plate', 'mermer');
  await expect(card).toHaveCSS('background-color', 'rgb(249, 237, 209)');
  await expect(card.locator('.cash')).toHaveCSS('color', 'rgb(59, 42, 20)');
});
test('mağazadan kuşanılan zar yalnızca oyuncu zar attığında görünür', async ({ page, request }) => {
  const account = await login(page, request);
  const headers = { Authorization: `Bearer ${account.token}` };
  expect((await request.post('/api/shop/buy', { headers, data: { item: 'lagun' } })).ok()).toBe(true);
  expect((await request.post('/api/shop/equip', { headers, data: { category: 'dice', item: 'lagun' } })).ok()).toBe(true);
  await bots(page);
  const dieFace = page.locator('#die1 .face').first();
  await expect(dieFace).not.toHaveCSS('background-color', 'rgb(8, 123, 120)');
  await page.getByRole('button', { name: 'Zar At', exact: true }).click();
  await expect(dieFace).toHaveCSS('background-color', 'rgb(8, 123, 120)');
});
test('3D dosyası yüklenemeyince otomatik 2D tahtaya geçilir', async ({ page, request }) => {
  await page.route('**/3d/view.js', (route) => route.abort());
  await login(page, request, 'low'); await bots(page);
  await expect(page.locator('#game')).toHaveClass(/g2d/);
  await expect(page.locator('.board-dom')).toBeVisible();
  await page.locator('.sq[data-idx="1"]').click(); await expect(page.locator('#modalBody')).toContainText('Sinop');
});
test('grafik ayarı oyun içinden değiştirilir ve saklanır', async ({ page, request }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await login(page, request, 'low'); await bots(page);
  await expect(page.locator('#game')).not.toHaveClass(/g2d/, { timeout: 30000 });
  await page.locator('#tbMoreBtn').click(); await page.locator('#graphicsBtn').click();
  await page.locator('#gameQuality').selectOption('2d');
  await expect(page.locator('#game')).toHaveClass(/g2d/);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('baron_graphics')))).toBe('2d');
  await page.locator('#tbMoreBtn').click(); await page.locator('#graphicsBtn').click();
  await page.locator('#gameQuality').selectOption('medium');
  await expect(page.locator('#game')).not.toHaveClass(/g2d/, { timeout: 30000 });
  expect(errors).toEqual([]);
});
test('şifre kurtarma ve değiştirme formları doğrulama yapar', async ({ page, request }) => {
  await page.goto('/'); await expect(page.locator('#auth')).toBeVisible();
  await page.locator('#forgotPasswordBtn').click();
  await page.locator('#passwordForm input[name=email]').fill('unknown@test.co');
  await page.locator('#passwordForm button').click();
  await expect(page.locator('#passwordStatus')).toContainText('E-posta hizmeti');
  await page.locator('[data-close]').click();
  await login(page, request);
  await page.locator('[data-settings]:visible').first().click();
  await page.locator('#changePasswordBtn').click();
  await page.locator('input[name=current]').fill('secret123'); await page.locator('input[name=password]').fill('newsecret123'); await page.locator('input[name=confirm]').fill('different123');
  await page.locator('#passwordForm button').click(); await expect(page.locator('#passwordStatus')).toHaveText('Şifreler eşleşmiyor.');
});
