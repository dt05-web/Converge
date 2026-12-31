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
  const { app } = await buildApp({ testOnlySkipEmailVerification: true });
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
  await page.goto(path);
  const prose = page.locator('.document-prose');
  await expect(prose).toBeEditable({ timeout: 15000 });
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
});
