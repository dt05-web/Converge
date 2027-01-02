import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium, expect } from '@playwright/test';
import { buildApp } from '../../apps/server/dist/app.js';
import { createGateway, startWeb } from './render-server.mjs';

test('Render gateway serves the editor and persists colors', { timeout: 90000 }, async t => {
  const origin = 'http://127.0.0.1:3500';
  process.env.NODE_ENV = 'test';
  process.env.PGLITE_DATA_DIR = 'memory://';
  process.env.PUBLIC_ORIGIN = origin;
  delete process.env.DATABASE_URL;
  const { app, db } = await buildApp({ testOnlySkipEmailVerification: true });
  await db.query('SELECT id, user_id, public_key FROM call_devices LIMIT 0');
  t.after(() => app.close());
  await app.ready();
  const web = await startWeb();
  t.after(() => web.worker.terminate());
  const gateway = createGateway(app, web.handle);
  gateway.listen(3500, '127.0.0.1');
  await once(gateway, 'listening');
  t.after(() => gateway.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL: origin });
  const headers = { origin };
  assert.equal((await page.request.get('/api/ready')).status(), 200);
  const register = await page.request.post('/api/auth/register', {
    headers, data: { name: 'CI editor', email: 'editor@example.test', password: 'CI-editor-test-2026!' },
  });
  assert.equal(register.status(), 201);
  const created = await page.request.post('/api/documents', {
    headers, data: { title: 'Kiểm tra bảng màu' },
  });
  assert.ok(created.ok());
  const { document } = await created.json();
  const path = '/documents/' + document.id;
  const call = '/api' + path + '/call';
  assert.equal((await fetch(origin + call)).status, 401);
  assert.equal((await page.request.get(call)).status(), 200);
  const mobile = await browser.newPage({ baseURL: origin, viewport: { width: 390, height: 844 },
    storageState: await page.context().storageState() });
  await mobile.addInitScript(() => {
    for (const method of ['showPopover', 'hidePopover'])
      Object.defineProperty(HTMLElement.prototype, method, { value: undefined, configurable: true });
  });
  await mobile.goto('/');
  const avatar = mobile.locator('.account-avatar-trigger');
  await expect(avatar).toBeVisible();
  await avatar.click();
  await expect(mobile.locator('.account-menu')).toBeVisible();
  await mobile.keyboard.press('Escape');
  await expect(mobile.locator('.account-menu')).toBeHidden();
  await mobile.close();
  await page.goto(path);
  const prose = page.locator('.document-prose');
  await expect(prose).toBeEditable({ timeout: 15000 });
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Mở bình luận').click();
  const review = page.locator('.document-review-panel');
  await expect(review.getByRole('heading', { name: 'Bình luận', exact: true })).toBeVisible();
  await expect(review.getByRole('tablist')).toHaveCount(0);
  await expect(review.getByRole('textbox', { name: 'Nội dung bình luận' })).toBeVisible();
  await expect(review.getByRole('combobox', { name: 'Giao nhiệm vụ cho' })).toHaveCount(0);
  await button('Giao việc').click();
  await expect(review.getByRole('combobox', { name: 'Giao nhiệm vụ cho' })).toBeVisible();
  await button('Đóng bình luận').click();
  await button('Rà soát').click();
  await expect(review.getByRole('heading', { name: 'Rà soát' })).toBeVisible();
  await expect(review.getByRole('button', { name: 'Phê duyệt', exact: true })).toBeVisible();
  await button('Đóng rà soát').click();
  await prose.fill('Converge');
  await prose.press('Control+a');
  await page.getByRole('button', { name: 'Bảng màu chữ', exact: true }).click();
  const palette = page.getByRole('group', { name: 'Bảng màu chữ', exact: true });
  await expect(palette).not.toContainText(/#[0-9a-f]{6}/i);
  await palette.getByRole('button', { name: 'Đỏ', exact: true }).click();
  await expect(prose.locator('span[style*="color"]')).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(page.locator('.editor-footer')).toContainText('Đã lưu trên máy chủ', { timeout: 15000 });
  await page.reload();
  await expect(prose.locator('span[style*="color"]')).toHaveCSS('color', 'rgb(255, 0, 0)');
  await prose.press('Control+End');
  await prose.press('Enter');
  const tableTools = page.getByRole('button', { name: 'Công cụ bảng', exact: true });
  await tableTools.click();
  await page.getByRole('button', { name: 'Chèn bảng 3 × 3', exact: true }).click();
  const cell = prose.locator('th').first();
  await cell.click();
  await tableTools.click();
  await page.getByRole('button', { name: 'Thuộc tính bảng', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Thuộc tính bảng' });
  for (const label of ['nền ô', 'đường viền']) {
    const name = 'Bảng màu ' + label;
    await dialog.getByRole('button', { name, exact: true }).click();
    const colors = dialog.getByRole('group', { name, exact: true });
    await expect(colors).not.toContainText(/#[0-9a-f]{6}/i);
    await colors.getByRole('button', { name: 'Xanh biển', exact: true }).click();
    await dialog.getByRole('button', { name: 'Áp dụng Màu ' + label, exact: true }).click();
  }
  await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
  await expect(cell).toHaveCSS('background-color', 'rgb(61, 133, 198)');
  await expect(cell).toHaveCSS('border-top-color', 'rgb(61, 133, 198)');
  await expect(page.locator('.editor-footer')).toContainText('Đã lưu trên máy chủ', { timeout: 15000 });
  await page.locator('.docs-view-tools select:has(option[value=suggesting])').selectOption('suggesting');
  const send = button('Gửi đề xuất');
  await expect(send).toBeDisabled();
  await expect(button('Gửi riêng từng vùng')).toHaveCount(0);
  await prose.press('Control+End');
  await prose.press('x');
  await expect(send).toBeEnabled();
  await prose.press('Control+z');
  await expect(send).toBeDisabled();
  await button('Tùy chọn').click();
  await expect(button('Gửi riêng từng vùng')).toBeVisible();
});
