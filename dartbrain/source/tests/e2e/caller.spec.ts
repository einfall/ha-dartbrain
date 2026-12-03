import { createHash } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import { clickBoard, clickS20, clickT20, clickT19, setupLocalMatch, submitVisit } from './appHelpers';
import { defaultCallerSettings, type CallerSettings } from '../../src/shared/callerSettings';
import type { CallerManifest } from '../../src/shared/callerLibrary';
import type { EffectRule } from '../../src/shared/dartEffects';

function wav() {
  const buffer = Buffer.alloc(44 + 1600); buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(8000, 24);
  buffer.writeUInt32LE(16000, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(1600, 40); return buffer;
}
async function localLibrary(page: Page, options: Partial<CallerSettings> = {}, rules: EffectRule[] = []) {
  const settings = { ...defaultCallerSettings, enabled: true, activeCallerId: 'test', events: false, checkouts: false, ...options };
  const names = [...Array.from({ length: 181 }, (_, i) => String(i)), ...Array.from({ length: 20 }, (_, i) => ['s', 'd', 't'].map(ring => ring + (i + 1))).flat(),
    'gameshot', 'setshot', 'matchshot', 'gameon', 'outside', 'busted', 'you_require', 'double', 'triple'];
  const idFor = (name: string) => createHash('sha256').update(name).digest('hex') + '.wav';
  const manifest: CallerManifest = { version: 1, id: 'test', name: 'Lokale Teststimme', revision: 'r1', installedAt: 1,
    files: names.map(name => ({ id: idFor(name), name: name + '.wav', url: '/api/dartbrain/callers/test/files/' + idFor(name), bytes: wav().length, sha256: 'a'.repeat(64), mime: 'audio/wav' })),
    triggers: Object.fromEntries(names.map(name => [name, [idFor(name)]])) };
  let libraryRequests = 0;
  await page.route('**/api/dartbrain/callers/settings', async route => {
    if (route.request().method() === 'PUT') Object.assign(settings, route.request().postDataJSON());
    await route.fulfill({ json: settings });
  });
  await page.route('**/api/dartbrain/callers', route => { libraryRequests++; return route.fulfill({ json: { callers: [{ source: { id: 'test', name: 'Lokale Teststimme', type: 'url', baseUrl: 'https://download-only.invalid/' }, manifest: {
    version: 1, id: 'test', name: manifest.name, revision: 'r1', installedAt: 1, fileCount: manifest.files.length, totalBytes: manifest.files.length * wav().length,
  }, job: null }] } }); });
  await page.route('**/api/dartbrain/callers/test/manifest*', route => route.fulfill({ json: manifest }));
  await page.route('**/api/dartbrain/callers/test/files/*', route => route.fulfill({ contentType: 'audio/wav', body: wav() }));
  await page.route('**/api/dartbrain/assets/custom.wav', route => route.fulfill({ contentType: 'audio/wav', body: wav() }));
  await page.route('**/api/dartbrain/assets/visual.gif', route => route.fulfill({ contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64') }));
  await page.route('**/api/dartbrain/effects', route => route.fulfill({ json: { rules, giphyApiKey: '' } }));
  await page.addInitScript(({ labels }) => {
    localStorage.setItem('dartbrain.play.advance', 'off');
    const state = window as unknown as { __played: string[]; __audioPeak: number; __activeAudio: number; __effectStarts: number; __intervals: [number, number][]; __trace: { action: string; path?: string; active: number; at: number }[]; __gains: GainNode[]; __lastDart?: object; __callerSocket?: WebSocket };
    state.__played = []; state.__audioPeak = 0; state.__activeAudio = 0; state.__effectStarts = 0; state.__gains = []; state.__trace = []; state.__intervals = [];
    const payloadPaths = new WeakMap<ArrayBuffer, string>(), decodedPaths = new WeakMap<AudioBuffer, string>();
    const request = window.fetch;
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const response = await request(...args);
      const pathname = new URL(response.url || String(args[0]), location.href).pathname;
      if (pathname.endsWith('.wav')) {
        const bytes = response.arrayBuffer.bind(response);
        response.arrayBuffer = async () => { const data = await bytes(); payloadPaths.set(data, pathname); return data; };
      }
      return response;
    };
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = function (data: ArrayBuffer) {
      const path = payloadPaths.get(data);
      return decode.call(this, data).then(buffer => { if (path) decodedPaths.set(buffer, path); return buffer; });
    };
    const createGain = AudioContext.prototype.createGain;
    AudioContext.prototype.createGain = function () { const gain = createGain.call(this); state.__gains.push(gain); return gain; };
    const create = AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource = function () {
      const source = create.call(this), start = source.start;
      let counted = false;
      // Register before the app's completion listener. Native ended dispatch can run promise
      // microtasks before a later observer, otherwise a finished clip looks briefly concurrent.
      source.addEventListener('ended', () => {
        if (counted) { state.__activeAudio--; state.__trace.push({action:'end',path:decodedPaths.get(source.buffer!),active:state.__activeAudio,at:performance.now()}); }
      }, { once: true });
      source.start = function (...args: Parameters<AudioBufferSourceNode['start']>) {
        if ((source.buffer?.length ?? 0) > 10) {
          const path = decodedPaths.get(source.buffer!);
          if (path && labels[path]) state.__played.push(labels[path]);
          else state.__effectStarts++;
          counted = true;
          const actualStart = Math.max(source.context.currentTime, args[0] ?? 0);
          state.__intervals.push([actualStart, actualStart + source.buffer!.duration]);
          state.__audioPeak = Math.max(state.__audioPeak, ++state.__activeAudio);
          state.__trace.push({action:'start',path,active:state.__activeAudio,at:performance.now()});
        }
        return start.apply(source, args);
      };
      return source;
    };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { speak() { throw new Error('Remote/device speech is forbidden'); } } });
    const Base = WebSocket;
    window.WebSocket = class extends Base {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (String(url).includes('/ws')) { state.__callerSocket = this; this.addEventListener('message', event => {
          try { const message = JSON.parse(String(event.data)); if (message.type === 'dart_hit') state.__lastDart = message; } catch { /* Binary media. */ }
        }); }
      }
    };
  }, { labels: Object.fromEntries(manifest.files.map(file => [file.url, file.name.replace('.wav', '')])) });
  return { settings, manifest, ready: () => expect.poll(() => libraryRequests).toBeGreaterThan(0) };
}
const played = (page: Page) => page.evaluate(() => (window as unknown as { __played: string[] }).__played);

test('plays local live dart clips once, ignores duplicate envelopes and reloads without replay', async ({ page }) => {
  const library = await localLibrary(page, { everyDart: true, totals: false });
  await setupLocalMatch(page, ['Ben'], 501); await library.ready();
  await clickS20(page); await clickS20(page);
  await expect.poll(() => played(page)).toEqual(['s20', 's20']);
  await page.evaluate(() => { const state = window as unknown as { __callerSocket: WebSocket; __lastDart: object }; state.__callerSocket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(state.__lastDart) })); });
  await expect.poll(() => played(page)).toEqual(['s20', 's20']);
  await page.reload(); await expect(page.locator('[data-visit-slot]').nth(1)).toContainText('S20'); await library.ready();
  expect(await played(page)).toEqual([]); await clickS20(page); await expect.poll(() => played(page)).toEqual(['s20']);
});
test('individual effect audio wins, visual-only rules allow caller and different event audio stays serial', async ({ page }) => {
  const library = await localLibrary(page, { everyDart: true, totals: false }, [
    { id: 'custom', match: { kind: 'field', value: 'T20' }, sound: { kind: 'asset', url: '/api/dartbrain/assets/custom.wav' }, visual: null },
    { id: 'visual', match: { kind: 'field', value: 'S20' }, sound: null, visual: { kind: 'asset', url: '/api/dartbrain/assets/visual.gif', durationMs: 100 } },
  ]);
  const external: string[] = []; page.on('request', request => { if (new URL(request.url()).hostname === 'download-only.invalid') external.push(request.url()); });
  await setupLocalMatch(page, ['Ben'], 501); await library.ready();
  await clickT20(page); await clickS20(page); await clickS20(page);
  await expect.poll(() => played(page)).toEqual(['s20', 's20']);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __effectStarts: number }).__effectStarts)).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { __audioPeak: number }).__audioPeak)).toBe(1);
  expect(external).toEqual([]);
  const intervals = await page.evaluate(() => (window as unknown as { __intervals: [number, number][] }).__intervals);
  expect(intervals.every((interval, index) => !index || interval[0] >= intervals[index - 1][1] - .00001)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __gains: GainNode[] }).__gains.some(gain => Math.abs(gain.gain.value - .8) < .00001))).toBe(true);
});
test('calls finalized totals and composes local checkout requirements at turn start without historical replay', async ({ page }) => {
  const library = await localLibrary(page, { checkouts: true });
  await setupLocalMatch(page, ['Ben'], 301); await library.ready();
  await clickT20(page); await clickT20(page); await clickT20(page); await submitVisit(page);
  await expect.poll(() => played(page)).toEqual(['180', 'you_require', '121']);
  await page.reload(); await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible(); await library.ready();
  expect(await played(page)).toEqual([]);
});
test('calls real bust and checkout locally and reserves distinct set and match events', async ({ page }) => {
  const library = await localLibrary(page, { events: true });
  await setupLocalMatch(page, ['Ben'], 301); await library.ready();
  await expect.poll(() => played(page)).toContain('gameon');
  await clickT20(page); await clickT20(page); await clickT20(page); await submitVisit(page);
  await clickT20(page); await clickT20(page);
  await expect.poll(async () => (await played(page)).filter(name => name !== 'gameon')).toEqual(['180', 'busted']);
  await submitVisit(page); await clickT20(page); await clickT19(page);
  const angle = 144 * Math.PI / 180;
  await clickBoard(page, Math.round(500000 + 366000 * Math.sin(angle)), Math.round(500000 + 366000 * Math.cos(angle)));
  await expect.poll(async () => (await played(page)).filter(name => name !== 'gameon')).toEqual(['180', 'busted', 'gameshot']);
});
