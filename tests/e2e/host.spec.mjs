import { test, expect } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer as https } from 'node:https';
import { request } from 'node:http';
import { Engine } from '../../src/engine.mjs';
import { createServer } from '../../src/server.mjs';

test('a private HTTPS proxy pairs a phone, restores its session and supports sign-out and revocation', { tag: '@ui' }, async ({ browser }, info) => {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-proxy-'));
  const key = join(dir, 'key.pem'), cert = join(dir, 'cert.pem');
  const engine = new Engine({ dataDir: dir, desktop: true });
  let local, proxy, context;
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
      '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
    proxy = https({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
      const upstream = request({ host: '127.0.0.1', port: local.address().port, method: req.method, path: req.url,
        headers: { ...req.headers, connection: 'close' } }, response => {
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      });
      upstream.on('error', () => res.destroy());
      req.pipe(upstream);
    });
    proxy.listen(0, '127.0.0.1');
    await once(proxy, 'listening');
    const origin = 'https://127.0.0.1:' + proxy.address().port;
    local = createServer(engine, { desktop: { resources: dir, token: 'operator', origin } });
    local.listen(0, '127.0.0.1');
    await once(local, 'listening');
    const control = async (action, id) => (await fetch('http://127.0.0.1:' + local.address().port + '/api/host/devices', {
      method: 'POST', headers: { authorization: 'Bearer operator', 'content-type': 'application/json' },
      body: JSON.stringify({ action, id }),
    })).json();
    context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 820 }, colorScheme: 'light' });
    const page = await context.newPage();
    await page.goto(origin);
    const pair = async () => {
      await page.getByLabel('Device name').fill('Phone');
      await page.getByLabel('Pairing code').fill((await control('pair')).code);
      await page.getByRole('button', { name: 'Pair device' }).click();
      await expect(page.getByRole('link', { name: 'CLI' })).toBeVisible();
    };
    await expect(page.getByRole('heading', { name: 'Pair this device' })).toBeVisible();
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
    await page.screenshot({ path: info.outputPath('pair-light.png') });
    await pair();
    await page.reload();
    await expect(page.getByRole('link', { name: 'CLI' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('phone-home.png') });
    await page.goto(origin + '/admin/projects/new');
    await expect(page.getByLabel('Repository path on server')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Browse folders' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose folder in the system dialog' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Sign out this device' }).click();
    await expect(page.getByLabel('Pairing code')).toBeVisible();
    expect(await control('devices')).toEqual([]);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ path: info.outputPath('pair-dark.png') });
    await pair();
    const [device] = await control('devices');
    await control('revoke', device.id);
    await expect(page.getByLabel('Pairing code')).toBeVisible();
  } finally {
    await context?.close();
    proxy?.close(); proxy?.closeAllConnections();
    local?.stopDesktop(); local?.close(); local?.closeAllConnections();
    await engine.shutdown(); engine.store.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
