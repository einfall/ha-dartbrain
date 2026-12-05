import { expect, test as base, type Page } from '@playwright/test';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, request, type IncomingMessage } from 'node:http';
import { createServer as reservePort, type AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { installFakeCamera } from './fakeCamera';
import { clickT20, pairingCode, renameScorerDevice, skipOnboarding } from './appHelpers';

const root = fileURLToPath(new URL('../..', import.meta.url));
const prefix = '/api/ingress/dartbrain-layout-test';
let buildDirectory: string;
let clientDirectory: string;

// Model the deployed ingress literal-URL rules, not a prefix-aware development server. In
// particular, the gateway does not repair URLs assembled at runtime by a bundler preload helper.
function rewriteBody(body: string, type: string): string {
  if (/^(text\/html|application\/javascript|text\/javascript|application\/json)/.test(type)) {
    body = body.replace(/(["'`])\/(api\/|assets\/|models\/|wasm\/|images\/|fonts\/|favicon\.svg|THIRD-PARTY-NOTICES\.txt)/g, '$1' + prefix + '/$2');
  }
  if (/^(application\/javascript|text\/javascript)/.test(type)) {
    body = body.replace(/(\{basename:[A-Za-z_$][\w$]*)(,children:)/g, '$1=`' + prefix + '`$2')
      .replace(/window\.location\.pathname/g, '(window.location.pathname.slice("' + prefix + '".length)||"/")')
      .replace(/(\$\{window\.location\.host\})\/ws/g, '$1' + prefix + '/ws');
  }
  if (/^text\/css/.test(type)) body = body.replace(/(url\(\s*["']?)\/(?!\/)/g, '$1' + prefix + '/');
  return body;
}

interface Fixture { nativeUrl: string; ingressUrl: string; unprefixedAssets: string[] }
const test = base.extend<{ app: Fixture }>({
  app: async ({}, use, info) => {
    const reservation = reservePort().listen(0, '127.0.0.1'); await once(reservation, 'listening');
    const port = (reservation.address() as AddressInfo).port; await new Promise<void>(resolve => reservation.close(() => resolve()));
    const directory = await mkdtemp(join(tmpdir(), 'dartbrain-ingress-data-'));
    const config = join(directory, 'config.json');
    await writeFile(config, JSON.stringify({ server: { http: { enabled: true, port }, https: { enabled: false } }, media: { enabled: false } }));
    const child = spawn(process.execPath, ['--import', 'tsx/esm', 'src/server/index.ts'], {
      cwd: root, env: { ...process.env, NODE_ENV: 'test', DEV_CLIENT: '0', QUIET: '1', CLIENT_DIR: clientDirectory,
        DARTBRAIN_CONFIG: config, DARTBRAIN_DATA_DIR: directory }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = ''; const collect = (chunk: Buffer) => { output = (output + chunk).slice(-2000); };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    const nativeUrl = 'http://127.0.0.1:' + port;
    const unprefixedAssets: string[] = [];
    const sockets = new Set<Duplex>();
    const headers = (req: IncomingMessage) => ({ ...req.headers, host: '127.0.0.1:' + port,
      ...(req.headers.origin ? { origin: nativeUrl } : {}), 'accept-encoding': 'identity' });
    const gateway = createServer((req, res) => {
      if (!req.url?.startsWith(prefix + '/')) {
        if (req.url?.startsWith('/assets/')) unprefixedAssets.push(req.url);
        res.writeHead(404); res.end('Outside ingress'); return;
      }
      const upstream = request(nativeUrl, { method: req.method, path: req.url.slice(prefix.length), headers: headers(req) }, response => {
        const chunks: Buffer[] = []; response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => {
          const type = String(response.headers['content-type'] ?? '');
          const original = Buffer.concat(chunks);
          const body = /^(text\/|application\/(javascript|json))/.test(type) ? Buffer.from(rewriteBody(original.toString(), type)) : original;
          const resultHeaders = { ...response.headers, 'content-length': body.length };
          delete resultHeaders['transfer-encoding'];
          res.writeHead(response.statusCode ?? 502, resultHeaders); res.end(body);
        });
      });
      upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); }); req.pipe(upstream);
    });
    gateway.on('connection', socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
    gateway.on('upgrade', (req, socket, head) => {
      if (!req.url?.startsWith(prefix + '/')) { socket.destroy(); return; }
      const upstream = request(nativeUrl, { method: 'GET', path: req.url.slice(prefix.length), headers: headers(req) });
      upstream.on('upgrade', (response, target, upstreamHead) => {
        sockets.add(target); target.once('close', () => sockets.delete(target));
        socket.write('HTTP/1.1 101 Switching Protocols\r\n' + Object.entries(response.headers).map(([key, value]) => key + ': ' + value).join('\r\n') + '\r\n\r\n');
        if (upstreamHead.length) socket.write(upstreamHead);
        if (head.length) target.write(head);
        socket.pipe(target).pipe(socket);
      });
      upstream.on('error', () => socket.destroy()); upstream.end();
    });
    try {
      await expect.poll(() => output, { timeout: 20000 }).toContain('DartBrain server listening on:');
      gateway.listen(0, '127.0.0.1'); await once(gateway, 'listening');
      const ingressUrl = 'http://127.0.0.1:' + (gateway.address() as AddressInfo).port + prefix;
      await use({ nativeUrl, ingressUrl, unprefixedAssets });
    } finally {
      await info.attach('ingress-unprefixed-assets', { body: JSON.stringify(unprefixedAssets), contentType: 'application/json' });
      for (const socket of sockets) socket.destroy();
      if (gateway.listening) await new Promise<void>(resolve => gateway.close(() => resolve()));
      if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; }
      await rm(directory, { recursive: true, force: true });
    }
  },
});

test.beforeAll(async () => {
  if (process.env.DARTBRAIN_INGRESS_CLIENT_DIR) { clientDirectory = process.env.DARTBRAIN_INGRESS_CLIENT_DIR; return; }
  buildDirectory = await mkdtemp(join(tmpdir(), 'dartbrain-ingress-build-')); clientDirectory = join(buildDirectory, 'client');
  await promisify(execFile)(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', clientDirectory, '--emptyOutDir'], { cwd: root });
  // The Vite plugin copies LiteRT into its fixed release outDir. This isolated production
  // fixture also runs a real camera, so it needs the same runtime files in its private outDir.
  await cp(join(root, 'node_modules/@litertjs/core/wasm'), join(clientDirectory, 'wasm'), {recursive:true});
});
test.afterAll(async () => { if (buildDirectory) await rm(buildDirectory, { recursive: true, force: true }); });

async function profiles(page: Page, app: Fixture) {
  const catalog: { id: string | number; url: string }[] = JSON.parse(await readFile(join(root, 'src/shared/assets/netflix_avatars.json'), 'utf8'));
  const image = await readFile(join(root, 'tests/media/board-empty.jpg'));
  for (const [index, name] of ['Ben', 'Jan', 'Marco', 'Tom'].entries()) {
    const avatar = catalog[index];
    await page.route(avatar.url, route => route.fulfill({ contentType: 'image/jpeg', body: image,
      headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' } }));
    expect((await page.request.post(app.nativeUrl + '/api/dartbrain/profiles', { data: { name, avatarId: String(avatar.id) } })).ok()).toBe(true);
  }
}

async function compactProfiles(page: Page) {
  const group = page.getByRole('group', { name: 'Spieler auswählen' });
  await expect(group.getByRole('button', { name: 'Ben', exact: true })).toBeVisible();
  await expect.poll(() => group.evaluate(element => getComputedStyle(element).display)).toBe('grid');
  const images = group.locator('.profile-avatar img'); await expect(images).toHaveCount(4);
  await expect.poll(() => images.evaluateAll(nodes => nodes.every(node => {
    const image = node as HTMLImageElement, bounds = image.getBoundingClientRect();
    return image.complete && image.naturalWidth > 100 && bounds.width === 48 && bounds.height === 48;
  }))).toBe(true);
  await images.evaluateAll(nodes => Promise.all(nodes.map(node => (node as HTMLImageElement).decode())));
  const sizes = await group.locator('.local-profile-selection__tile').evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect(); return { width: rect.width, height: rect.height };
  }));
  expect(sizes.every(rect => rect.width < 160 && rect.height < 140)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
}

for (const width of [375, 393]) {
  test('phone profiles stay compact through ingress at ' + width + 'px and survive nested route reloads', async ({ page, app }, info) => {
    await page.setViewportSize({ width, height: 852 });
    if (width === 393) await page.addInitScript(() => localStorage.setItem('dartbrain_frontend_color_scheme_v1', 'light'));
    await profiles(page, app);
    await page.goto(app.ingressUrl + '/'); await page.getByRole('button', { name: 'Spielen', exact: true }).click();
    await page.waitForURL('**/lobby/**'); await compactProfiles(page);
    const group = page.getByRole('group', { name: 'Spieler auswählen' });
    const ben = group.getByRole('button', { name: 'Ben', exact: true });
    await ben.click(); await expect(ben).toHaveAttribute('aria-pressed', 'true');
    await ben.click(); await expect(ben).toHaveAttribute('aria-pressed', 'false');
    await ben.click(); await expect(ben).toHaveAttribute('aria-pressed', 'true');
    await page.reload(); await compactProfiles(page); await expect(ben).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: info.outputPath('iphone-profile-selection-' + width + '.png'), fullPage: true });
    expect(app.unprefixedAssets).toEqual([]);
    await page.getByRole('button', { name:/^(?:Spiel erstellen|Start Match)$/ }).click(); await page.waitForURL('**/match/**');
    await expect(page.getByTestId('dartboard')).toBeVisible();
    await expect(page.getByTestId('connection-indicator')).toHaveCount(0);
    await page.reload(); await expect(page.getByTestId('dartboard')).toHaveAttribute('data-can-throw', 'true');
    await expect(page.getByTestId('connection-indicator')).toHaveCount(0);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = page.getByTestId('dartbrain-settings-page'); await expect(settings).toBeVisible();
    await settings.getByRole('tab', { name: 'Training', exact: true }).click();
    await expect(settings.getByRole('heading', { name: 'Sammelsessions', exact: true })).toBeVisible();
    await settings.getByRole('button', { name: 'Zurück', exact: true }).click(); await expect(settings).toHaveCount(0);
    expect(app.unprefixedAssets).toEqual([]);
    await page.screenshot({ path: info.outputPath('iphone-match-' + width + '.png'), fullPage: true });
  });
}

test('native production entry retains compact profiles and deep route refresh', async ({ page, app }) => {
  await page.setViewportSize({ width: 393, height: 852 }); await profiles(page, app);
  await page.goto(app.nativeUrl + '/'); await page.getByRole('button', { name: 'Spielen', exact: true }).click();
  await compactProfiles(page); await page.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name: 'Ben', exact: true }).click();
  await page.reload(); await compactProfiles(page);
  await page.getByRole('button', { name:/^(?:Spiel erstellen|Start Match)$/ }).click(); await page.waitForURL('**/match/**');
  await page.reload(); await expect(page.getByTestId('dartboard')).toHaveAttribute('data-can-throw', 'true');
});

for (const ingress of [false, true]) {
  test('keeps the guide inside DartBrain ' + (ingress ? 'through ingress' : 'on the direct address'), async ({ page, app, context }, info) => {
    const appUrl = ingress ? app.ingressUrl : app.nativeUrl;
    await page.setViewportSize({ width: 393, height: 852 });
    await profiles(page, app);
    await page.goto(appUrl + '/');
    const guide = page.getByRole('region', { name: 'Spielanleitung', exact: true });
    const closeGuide = guide.getByRole('button', { name: 'Zurück', exact: true });

    async function expectEmbeddedGuide() {
      await expect(guide).toBeVisible();
      await expect(guide.getByRole('heading', { name: 'Spielanleitung', exact: true })).toBeVisible();
      await expect(page.getByRole('dialog', { name: 'Spielanleitung', exact: true })).toHaveCount(0);
      await expect(guide.locator('iframe')).toHaveAttribute('src', appUrl + '/spielanleitung/index.html');
      await expect(guide.frameLocator('iframe').getByRole('heading', { name: /Dein Spiel.*Deine Kameras/ })).toBeVisible();
      await expect(page).toHaveURL(appUrl + '/guide');
      expect(context.pages()).toEqual([page]);
    }

    const homeGuide = page.getByRole('button', { name: 'Anleitung', exact: true });
    await homeGuide.click();
    await expectEmbeddedGuide();
    await page.reload();
    await expectEmbeddedGuide();
    await closeGuide.click();
    await expect(guide).toBeHidden();
    await expect(homeGuide).toBeVisible();

    await page.getByRole('button', { name: 'Spielen', exact: true }).click();
    await page.getByRole('group', { name: 'Spieler auswählen' }).getByRole('button', { name: 'Ben', exact: true }).click();
    await page.getByRole('button', { name: 'Spiel erstellen', exact: true }).click();
    await page.waitForURL('**/match/**');
    const matchUrl = page.url();
    await clickT20(page);
    await expect(page.getByTestId('visit-total')).toHaveText('60');

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = page.getByTestId('dartbrain-settings-page');
    await expect(page).toHaveURL(appUrl + '/settings');
    await settings.getByRole('tab', { name: 'Darstellung', exact: true }).click();
    const source = settings.getByRole('link', { name: 'Source code', exact: true });
    await expect(source).toHaveAttribute('target', '_blank');
    await settings.getByRole('button', { name: 'Spielanleitung mit Bildern', exact: true }).click();
    await expectEmbeddedGuide();
    await expect(settings).toBeHidden();
    await page.screenshot({ path: info.outputPath('embedded-guide.png') });
    await closeGuide.click();
    await expect(guide).toBeHidden();
    await expect(page).toHaveURL(appUrl + '/settings');
    await settings.getByRole('button', { name: 'Zurück', exact: true }).click();
    await expect(page).toHaveURL(matchUrl);
    await expect(page.getByTestId('visit-total')).toHaveText('60');
    expect(app.unprefixedAssets).toEqual([]);
  });
}

test('scorer entry and its refresh resolve modules beneath ingress', async ({ page, app }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto(app.ingressUrl + '/scorer');
  await expect(page.getByRole('heading', { name: 'Scoring device', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Scoring device', exact: true })).toBeVisible();
  expect(app.unprefixedAssets).toEqual([]);
});


for (const cameraInIngress of [false, true]) test('private JPEG fallback preserves strict image references with ingress on the ' + (cameraInIngress ? 'camera' : 'owner'), async ({ browser, page, app }, info) => {
  const camera = await browser.newContext({ baseURL: app.nativeUrl, permissions: ['camera'] });
  const expectedPrefix = cameraInIngress ? '' : prefix;
  const received: string[] = [], missingObjectUrls: string[] = [];
  page.on('requestfailed', request => {
    if (request.url().startsWith('blob:') && request.failure()?.errorText.includes('ERR_FILE_NOT_FOUND')) missingObjectUrls.push(request.failure()!.errorText);
  });
  page.on('request', request => { if (request.method() === 'GET' && request.url().includes('/camera-preview/')) received.push(new URL(request.url()).pathname); });
  try {
    await profiles(page, app);
    await page.goto((cameraInIngress ? app.nativeUrl : app.ingressUrl) + '/');
    await page.getByRole('button', {name:'Spielen', exact:true}).click();
    await page.getByRole('group', {name:'Spieler auswählen'}).getByRole('button', {name:'Ben', exact:true}).click();
    await page.getByRole('button', {name:'Spiel erstellen', exact:true}).click();
    await page.waitForURL('**/match/**');
    await skipOnboarding(camera);
    const phone = await camera.newPage();
    // Force only the video transport unavailable to verify the JPEG fallback on both production entries.
    await phone.addInitScript(() => {
      Object.defineProperty(globalThis, 'VideoEncoder', {value:undefined, configurable:true});
      Object.defineProperty(globalThis, 'RTCPeerConnection', {value:undefined, configurable:true});
    });
    await installFakeCamera(phone, {empty: fileURLToPath(new URL('../media/board-empty.jpg', import.meta.url))});
    await phone.goto((cameraInIngress ? app.ingressUrl : app.nativeUrl) + '/scorer?e2e=1');
    await page.getByRole('button', {name:'Kameras', exact:true}).click();
    const menu = page.getByRole('dialog', {name:'Kameras', exact:true});
    await menu.getByRole('button', {name:'Gerät verbinden', exact:true}).click();
    await phone.getByPlaceholder('CODE').fill((await pairingCode(page).innerText()).trim());
    await phone.getByRole('button', {name:'Pair', exact:true}).click();
    await expect(phone.getByTestId('scorer-status')).toHaveText('Scoring for a player');
    await renameScorerDevice(phone, 'Native iPhone');
    const toggle=phone.getByRole('switch', {name:/^(?:Start camera|Resume camera|Turn camera off)$/});
    await expect(toggle).toBeEnabled({timeout:30000});
    await toggle.evaluate(element=>{const input=element as HTMLInputElement;if(!input.checked)input.click();});
    await expect(toggle).toBeChecked({timeout:30000});
    await menu.getByRole('tab', {name:'Native iPhone', exact:true}).click();
    const preview = menu.getByTestId('camera-settings-fallback');
    await expect(preview).toBeVisible({timeout:20000});
    await expect.poll(() => preview.evaluate((image:HTMLImageElement) => image.complete && image.naturalWidth >= 960)).toBe(true);
    await expect(preview).toHaveAttribute('src', new RegExp('^' + expectedPrefix + '/api/dartbrain/camera-preview/'));
    await expect(menu.getByText('Die Bildreferenz gehört zu einer anderen Kameraanfrage.', {exact:true})).toHaveCount(0);
    await expect(menu.getByRole('button', {name:'Kamera beenden', exact:true})).toBeVisible();
    await expect(menu.getByText('Die ausgewählte Kamera ist ausgeschaltet.', {exact:true})).toHaveCount(0);
    await menu.getByRole('button', {name:'Kalibrieren', exact:true}).click();
    await expect(menu.getByRole('button', {name:'Bild aktualisieren', exact:true})).toBeVisible();
    await menu.getByRole('button', {name:'Abbrechen', exact:true}).click();
    await menu.getByRole('button', {name:'Kameras schließen', exact:true}).click();
    await page.getByRole('button', {name:'Ansicht wählen', exact:true}).click();
    await page.getByRole('menuitem', {name:'Native iPhone', exact:true}).click();
    const board = page.getByTestId('remote-board-preview');
    await expect(board).toBeVisible({timeout:15000});
    await expect.poll(() => board.evaluate((image:HTMLImageElement) => image.complete && image.naturalWidth >= 960)).toBe(true);
    const firstBoardSource=await board.getAttribute('data-source');
    await expect.poll(() => board.getAttribute('data-source'), {timeout:10000}).not.toBe(firstBoardSource);
    await expect.poll(() => board.evaluate((image:HTMLImageElement) => image.complete && image.naturalWidth >= 960)).toBe(true);
    await expect(page.getByTestId('board-camera-fps')).not.toHaveText('–', {timeout:10000});
    expect(missingObjectUrls).toEqual([]);
    expect(received.length).toBeGreaterThanOrEqual(2);
    expect(received.every(path => path.startsWith(expectedPrefix + '/api/dartbrain/camera-preview/'))).toBe(true);
    await info.attach('private-preview-owner-paths', {body:JSON.stringify(received), contentType:'application/json'});
    await page.screenshot({path:info.outputPath('ingress-native-phone-board-pills.png')});
  } finally { await camera.close(); }
});
