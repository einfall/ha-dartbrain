import { expect, type Page, type Locator } from '@playwright/test';
import { clickT19, clickT20, setSwitch, setupLocalMatch, submitVisit } from './appHelpers';
import { operatorKey, startTestBroker, test } from './dartbrain-fixtures';

test.use({ giphyApiKey: 'test-app-key' });

async function openSettings(page: Page, name: string) {
  await page.setExtraHTTPHeaders({Authorization:'Bearer '+operatorKey});
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByTestId('dartbrain-settings-page');
  await dialog.getByRole('tab',{name:name==='Home Assistant (MQTT)'?'Home Assistant':name,exact:true}).click();
  return dialog;
}

/** Keep actual pointer checks: the sticky save footer may cover controls at the scroll edge. */
async function checkEffectOption(checkbox:Locator) {
  await checkbox.evaluate(element=>element.scrollIntoView({block:'center',inline:'nearest'}));
  await checkbox.check();
}

async function openEffects(page: Page) {
  const dialog = page.getByTestId('dartbrain-settings-page');
  if (!new URL(page.url()).pathname.endsWith('/settings')) {
    await page.getByRole('button', { name: /^(Einstellungen|Settings)$/ }).click();
  }
  await dialog.getByRole('tab', { name: 'Treffer-Effekte' }).click();
  return dialog;
}

test('publishes each hit and then the corrected visit on separate topics for the configured board', async ({ page, browser, baseURL }) => {
  test.setTimeout(75_000);
  const broker = await startTestBroker();
  try {
    await setupLocalMatch(page, ['Alice']);
    const dialog = await openSettings(page, 'Home Assistant (MQTT)');
    await setSwitch(dialog.getByRole('switch', { name: 'MQTT aktivieren' }), true);
    await dialog.getByLabel('MQTT-Broker-URL', { exact: true }).fill('mqtt://127.0.0.1:'+broker.port);
    await dialog.getByLabel('Benutzername', { exact: true }).fill('board');
    await dialog.getByLabel('Passwort', { exact: true }).fill('test-only');
    await dialog.getByText('Bisherige MQTT-Topics',{exact:true}).click();
    await dialog.getByLabel(/^Treffer-Topic/).fill('dartbrain/integration/wurf');
    await dialog.getByLabel('Aufnahme-Topic', { exact: true }).fill('dartbrain/integration/aufnahme');
    const probed = page.waitForResponse(r => r.url().endsWith('/api/dartbrain/mqtt/test') && r.request().method() === 'POST');
    await dialog.getByRole('button', { name: 'Verbindung testen' }).click();
    expect((await probed).ok()).toBe(true);

    const saved = page.waitForResponse(r => r.url().endsWith('/api/dartbrain/mqtt') && r.request().method() === 'PUT');
    await dialog.getByRole('button', { name: 'Speichern & anwenden', exact: true }).click();
    const response = await saved;
    expect(response.ok()).toBe(true);
    expect(await response.text()).not.toContain('test-only');
    await dialog.getByRole('button', { name: 'Zurück', exact: true }).click();
    await expect.poll(broker.connections).toBeGreaterThanOrEqual(2);

    const legacyMessages=()=>broker.messages.filter(packet=>['dartbrain/integration/wurf','dartbrain/integration/aufnahme'].includes(packet.topic));
    for (let i = 0; i < 3; i++) await clickT20(page);
    await expect.poll(() => legacyMessages().length).toBe(3);
    await page.getByRole('button', { name: /^Wurf 2 korrigieren:/ }).click();
    const correction = page.getByRole('dialog', { name: 'Wurf 2 korrigieren' });
    await correction.getByRole('tab', { name: 'Scheibe', exact: true }).click();
    const correctBoard = correction.getByTestId('dartboard');
    const bounds = await correctBoard.boundingBox();
    if (!bounds) throw new Error('Correction board missing');
    await correctBoard.click({ position: { x: bounds.width / 2, y: bounds.height * 0.134 } });
    await expect(page.locator('[data-visit-slot]').nth(1).locator('[data-dart-value]')).toHaveText('D20');
    await submitVisit(page);
    await page.reload();

    const away = await browser.newContext({ baseURL });
    try {
      const opponent = await away.newPage();
      await setupLocalMatch(opponent, ['Bob']);
      await clickT20(opponent);
      await submitVisit(opponent);
    } finally { await away.close(); }

    // This last publish is a watermark for all earlier checks, including reload and the other board.
    await clickT20(page);
    await expect.poll(() => legacyMessages().length).toBe(5);
    const hits = broker.messages.filter(packet => packet.topic === 'dartbrain/integration/wurf').map(packet => {
      expect(packet).toMatchObject({ qos: 0, retain: false, topic: 'dartbrain/integration/wurf' });
      return JSON.parse(packet.payload.toString());
    });
    expect(hits.map(hit => hit.dart_number)).toEqual([1, 2, 3, 1]);
    expect(new Set(hits.map(hit => hit.dart_id)).size).toBe(4);
    expect(new Set(hits.map(hit => hit.match_id)).size).toBe(1);
    for (const hit of hits) {
      expect(hit).toMatchObject({ event_type: 'dart_hit', label: 'T20', points: 60, base: 20, mult: 3, source: 'manual' });
    }
    const final = legacyMessages()[3];
    expect(final).toMatchObject({ qos: 0, retain: false, topic: 'dartbrain/integration/aufnahme' });
    expect(JSON.parse(final.payload.toString())).toMatchObject({
      event_type: 'visit_finalized', player_name: 'Alice', match_id: hits[0].match_id,
      player_id: hits[0].player_id, visit_number: 1, leg_number: 1, total_points: 160, voided: false,
      darts: [
        { dart_id: hits[0].dart_id, label: 'T20', corrected: false },
        { dart_id: hits[1].dart_id, label: 'D20', corrected: true },
        { dart_id: hits[2].dart_id, label: 'T20', corrected: false },
      ],
    });
  } finally { await broker.close(); }
});

// A looping two-frame GIF with 400 ms per frame.
const gif = Buffer.from('R0lGODlhAgACAIEAAAAA/wAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAKAAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBKAABACwAAAAAAgACAIEAgAAAAAAAAAAAAAAIBgABCAQQEAA7', 'base64');

function threeSecondWav() {
  const samples = 8000 * 3;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); // PCM format chunk size
  wav.writeUInt16LE(1, 20);  // PCM
  wav.writeUInt16LE(1, 22);  // mono
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  return wav;
}

declare global {
  interface Window { effectAudioTest: { starts: number; ends: number }; }
}

test('previews a rule and plays one visual cycle while the longer sound continues after a real hit', async ({ page }) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    window.effectAudioTest = { starts: 0, ends: 0 };
    const nativeStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer && this.buffer.duration > 2.5) {
        window.effectAudioTest.starts++;
        this.addEventListener('ended', () => window.effectAudioTest.ends++, { once: true });
      }
      return nativeStart.apply(this, args);
    };
  });
  await setupLocalMatch(page, ['Alice']);
  const dialog = await openEffects(page);
  await dialog.getByRole('button', { name: 'Regel hinzufügen' }).click();
  const picker = dialog.getByRole('group', { name: 'Dartfeld', exact: true });
  await picker.getByText('3×', { exact: true }).click();
  await picker.getByRole('button', { name: '20', exact: true }).click();
  for (const [name, filename, mimeType, buffer] of [
    ['Sound', 'sound.wav', 'audio/wav', threeSecondWav()],
    ['GIF / Video', 'loop.gif', 'image/gif', gif],
  ] as const) {
    await checkEffectOption(dialog.getByRole('checkbox', { name, exact: true }));
    await dialog.getByLabel('Quelle für ' + name, { exact: true }).selectOption('upload');
    const uploaded = page.waitForResponse(r => r.url().includes('/api/dartbrain/assets?') && r.request().method() === 'POST');
    await dialog.getByLabel(name + ' hochladen', { exact: true }).setInputFiles({ name: filename, mimeType, buffer });
    expect((await uploaded).ok()).toBe(true);
  }
  const overlay = page.getByTestId('dart-effect-overlay');
  const inline = dialog.getByTestId('dart-effect-inline');
  await dialog.getByText('Vollbild', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Vorschau', exact: true }).click();
  await expect(overlay).toHaveCount(0);
  await expect(inline).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.effectAudioTest)).toEqual({ starts: 1, ends: 0 });
  // The animation plays once; its last frame remains visible until the longer sound finishes.
  await expect(inline).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.effectAudioTest.ends)).toBe(1);

  const saved = page.waitForResponse(r => r.url().endsWith('/api/dartbrain/effects') && r.request().method() === 'PUT');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await dialog.getByRole('button', { name: 'Zurück', exact: true }).click();
  await page.reload();
  // The actual board gesture unlocks automatic sound; there is no separate activation switch.
  await expect(overlay).toHaveCount(0);
  await Promise.all([clickT20(page), expect(overlay).toBeVisible()]);
  await expect.poll(() => page.evaluate(() => window.effectAudioTest)).toEqual({ starts: 1, ends: 0 });
  await expect(overlay).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.effectAudioTest.ends)).toBe(1);
  await page.reload();
  await expect(page.getByTestId('visit-total')).toHaveText('60');
  await expect(overlay).toHaveCount(0);
  expect(await page.evaluate(() => window.effectAudioTest.starts)).toBe(0);
});

test('configures a GIF and sound for Bust and Checkout and plays each on a submitted visit', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.addInitScript(() => localStorage.setItem('dartbrain.play.advance', 'off'));
  await setupLocalMatch(page, ['Alice'], 301);
  const dialog = await openEffects(page);
  await dialog.locator('.effects-editor').getByText('Spiel', { exact: true }).click();
  for (const trigger of ['Bust', 'Checkout']) {
    await dialog.getByRole('button', { name: '+ ' + trigger, exact: true }).click();
    const rule = dialog.locator('.effect-rule').filter({ has: page.getByLabel('Spielereignis') });
    for (const [name, filename, mimeType, buffer] of [
      ['Sound', 'sound.wav', 'audio/wav', threeSecondWav()], ['GIF / Video', 'loop.gif', 'image/gif', gif],
    ] as const) {
      await checkEffectOption(rule.getByRole('checkbox', { name, exact: true }));
      await rule.getByLabel('Quelle für ' + name, { exact: true }).selectOption('upload');
      const uploaded = page.waitForResponse(r => r.url().includes('/api/dartbrain/assets?') && r.request().method() === 'POST');
      await rule.getByLabel(name + ' hochladen', { exact: true }).setInputFiles({ name: filename, mimeType, buffer });
      expect((await uploaded).ok()).toBe(true);
    }
    await rule.getByRole('button', { name: 'Fertig', exact: true }).click();
  }
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog.getByText('Treffer-Effekte gespeichert.')).toBeVisible();
  const rules = (await (await page.request.get('/api/dartbrain/effects')).json()).rules;
  expect(rules).toEqual(['bust', 'checkout'].map(value => expect.objectContaining({
    match: { kind: 'game', value }, sound: expect.objectContaining({ kind: 'asset' }), visual: expect.objectContaining({ kind: 'asset' }),
  })));
  await dialog.getByRole('button', { name: 'Zurück', exact: true }).click();

  const overlay = page.getByTestId('dart-effect-overlay');
  const boardEffect = page.locator('[data-grid-item="board"]').getByTestId('dart-effect-board');
  for (let dart = 0; dart < 3; dart++) await clickT20(page);
  await submitVisit(page);
  await expect(boardEffect).toHaveCount(0);
  for (let dart = 0; dart < 2; dart++) await clickT20(page);
  await Promise.all([submitVisit(page), expect(boardEffect).toBeVisible()]);
  await expect(boardEffect).toHaveCSS('pointer-events', 'none');
  await expect(overlay).toHaveCount(0);
  await expect(boardEffect).toHaveCount(0);

  await clickT20(page);
  await clickT19(page);
  await page.getByRole('button', { name: 'Dart 3 eintragen' }).click();
  const picker = page.getByRole('dialog', { name: 'Alice · Dart 3' });
  await picker.getByText('2×', { exact: true }).click();
  await picker.getByRole('button', { name: '2', exact: true }).click();
  await picker.getByRole('button', { name: '4 Punkte bestätigen' }).click();
  await Promise.all([submitVisit(page), expect(boardEffect).toBeVisible()]);
  await expect(page.getByText('Alice wins!')).toBeVisible();
  await expect(overlay).toHaveCount(0);
});

test('previews Myinstants sounds, marks the imported result and keeps the local file and source after saving', async ({ page, context }) => {
  await page.setViewportSize({ width: 820, height: 880 });
  const mp3 = 'https://www.myinstants.com/media/sounds/-click-nice.mp3';
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.src.includes('/api/dartbrain/myinstants/preview?')) {
        this.addEventListener('playing', () => {
          document.documentElement.dataset.myinstantsPlaying = this.src;
        }, { once: true });
      }
      return play.call(this);
    };
  });
  await page.route('**/api/dartbrain/myinstants/search?*', route => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('name')).toBe('nice');
    const first = url.searchParams.get('page') === '1';
    const results = first ? [{ name: 'nice', slug: 'nice', sound: mp3 }]
      : Array.from({ length: 10 }, (_, index) => ({
        name: 'nice again ' + index, slug: 'nice-again-' + index,
        sound: 'https://www.myinstants.com/media/sounds/nice-again-' + index + '.mp3',
      }));
    return route.fulfill({ json: { results, hasMore: first } });
  });
  await page.route('**/api/dartbrain/myinstants/preview?*', route => {
    expect(new URL(route.request().url()).searchParams.get('sound')).toBe(mp3);
    return route.fulfill({ contentType: 'audio/wav', body: threeSecondWav() });
  });
  let importAttempts = 0;
  const soundBytes = threeSecondWav();
  await page.route('**/api/dartbrain/imports', route => {
    expect(route.request().postDataJSON()).toEqual({ kind: 'sound', url: mp3 });
    importAttempts++;
    if (importAttempts === 1) return route.fulfill({ status: 502, json: { error: 'Test: Download fehlgeschlagen.' } });
    return context.request.post('/api/dartbrain/assets?kind=sound', {
      headers: { 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'audio/wav' }, data: soundBytes,
    }).then(response => route.fulfill({ response }));
  });
  await page.goto('/');
  const dialog = await openEffects(page);
  await dialog.getByRole('button', { name: 'Regel hinzufügen' }).click();
  await dialog.getByRole('button', { name: 'Miss', exact: true }).click();
  await checkEffectOption(dialog.getByRole('checkbox', { name: 'Sound', exact: true }));
  await expect(dialog.getByLabel('Quelle für Sound', { exact: true })).toHaveValue('myinstants');
  const query = dialog.getByLabel('Suchbegriff', { exact: true });
  await expect(query).toHaveValue('dart');
  await query.fill('nice');
  await dialog.getByRole('button', { name: 'Suchen', exact: true }).click();
  const results = dialog.getByRole('list', { name: 'Myinstants-Suchergebnisse' });
  await expect(results.getByText('nice', { exact: true })).toBeVisible();
  await expect(results.getByRole('link', { name: 'Quelle auf Myinstants' })).toHaveAttribute('href', 'https://www.myinstants.com/de/instant/nice/');
  await expect(results.getByRole('link', { name: mp3, exact: true })).toHaveAttribute('href', mp3);
  await dialog.getByRole('button', { name: 'Weitere Ergebnisse' }).click();
  await expect(results.getByRole('listitem')).toHaveCount(11);
  await results.getByRole('button', { name: 'nice abspielen', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-myinstants-playing', /\/api\/dartbrain\/myinstants\/preview\?/);
  expect(importAttempts).toBe(0);
  await results.getByRole('button', { name: 'nice stoppen', exact: true }).click();
  await results.getByRole('button', { name: 'nice übernehmen', exact: true }).click();
  const result = results.getByRole('listitem').filter({ hasText: mp3 });
  await expect(result.getByRole('alert')).toHaveText('Test: Download fehlgeschlagen.');
  await result.getByRole('button', { name: 'nice übernehmen', exact: true }).click();
  await expect(result.getByText('✓ Ausgewählt')).toBeVisible();
  await expect(dialog.getByText('Sound lokal hinterlegt · nice')).toBeVisible();
  const save = dialog.getByRole('button', { name: 'Speichern', exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
  await expect(dialog.getByText('Treffer-Effekte gespeichert.')).toBeVisible();
  const { rules } = await (await page.request.get('/api/dartbrain/effects')).json();
  const localSound = rules[0].sound;
  expect(localSound).toMatchObject({
    kind: 'asset', url: expect.stringMatching(/^\/api\/dartbrain\/assets\/.+\.wav$/),
    myinstants: { name: 'nice', slug: 'nice', sound: mp3 },
  });
  const localAudio = await page.request.get(localSound.url);
  expect(localAudio.ok()).toBe(true);
  expect(await localAudio.body()).toEqual(soundBytes);
  expect(context.pages()).toEqual([page]);
  const outsideProvider = await page.request.get('/api/dartbrain/myinstants/preview', {
    params: { sound: 'https://example.com/media/sounds/example.mp3' },
    headers: { 'Sec-Fetch-Site': 'same-origin' },
  });
  expect(outsideProvider.status()).toBe(400);

  await page.reload();
  const reopened = await openEffects(page);
  await expect(reopened.getByText('Sound lokal hinterlegt · nice')).toBeVisible();
  await expect(reopened.getByRole('link', { name: mp3, exact: true })).toHaveAttribute('href', mp3);
  await reopened.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
  await expect(reopened.getByLabel('Quelle für Sound', { exact: true })).toHaveValue('myinstants');
  await reopened.getByLabel('Suchbegriff', { exact: true }).fill('nice');
  await reopened.getByRole('button', { name: 'Suchen', exact: true }).click();
  await expect(reopened.getByText('✓ Ausgewählt')).toBeVisible();
});

test('searches Voicy, previews a clip and saves its source with the local sound', async ({ page, context }) => {
  const sound = 'https://files.voicy.network/public/Content/Clips/Sound/47f0311a-7b87-4b6c-a416-6d6af5967817.mp3';
  const first = { name: 'Doorbell double ding', slug: 'first', sound };
  await page.route('**/api/dartbrain/voicy/search?*', route => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('name')).toBe('double');
    const firstPage = params.get('page') === '1';
    return route.fulfill({ json: {
      results: [firstPage ? first : { ...first, name: 'Another clip', slug: 'second' }], hasMore: firstPage,
    } });
  });
  await page.route('**/api/dartbrain/voicy/preview?*', route => {
    expect(new URL(route.request().url()).searchParams.get('sound')).toBe(sound);
    return route.fulfill({ contentType: 'audio/wav', body: threeSecondWav() });
  });
  await page.route('**/api/dartbrain/imports', async route => {
    expect(route.request().postDataJSON()).toEqual({ kind: 'sound', url: sound });
    const response = await context.request.post('/api/dartbrain/assets?kind=sound', {
      headers: { 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'audio/wav' }, data: threeSecondWav(),
    });
    await route.fulfill({ response });
  });
  await page.goto('/');
  const dialog = await openEffects(page);
  await dialog.getByRole('button', { name: 'Regel hinzufügen' }).click();
  await dialog.getByRole('button', { name: 'Bull', exact: true }).click();
  await checkEffectOption(dialog.getByRole('checkbox', { name: 'Sound', exact: true }));
  const selector = dialog.getByLabel('Quelle für Sound', { exact: true });
  await expect(selector).toHaveValue('myinstants');
  await selector.selectOption('voicy');
  await expect(dialog.getByLabel('Suchbegriff')).toHaveValue('double');
  await dialog.getByRole('button', { name: 'Suchen', exact: true }).click();
  const list = dialog.getByRole('list', { name: 'Voicy-Suchergebnisse' });
  await expect(list.getByRole('link', { name: sound, exact: true })).toHaveAttribute('href', sound);
  await dialog.getByRole('button', { name: 'Weitere Ergebnisse' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(2);
  const preview = page.waitForResponse(response => response.url().includes('/voicy/preview?') && response.ok());
  await list.getByRole('button', { name: 'Doorbell double ding abspielen', exact: true }).click();
  await preview;
  await list.getByRole('button', { name: 'Doorbell double ding übernehmen', exact: true }).click();
  await expect(list.getByText('✓ Ausgewählt')).toBeVisible();
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog.getByText('Treffer-Effekte gespeichert.')).toBeVisible();
  const { rules } = await (await page.request.get('/api/dartbrain/effects')).json();
  expect(rules[0].sound).toMatchObject({ kind: 'asset', url: expect.stringMatching(/^\/api\/dartbrain\/assets\//), voicy: first });
  await page.reload();
  const reopened = await openEffects(page);
  await expect(reopened.getByText('Sound lokal hinterlegt · Doorbell double ding')).toBeVisible();
  await reopened.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
  await expect(reopened.getByLabel('Quelle für Sound', { exact: true })).toHaveValue('voicy');
});

test('searches GIPHY, previews a result and stores only its identifier on a field rule', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(crypto, 'randomUUID', { value: undefined }));
  const media = 'https://media.giphy.com/media/DartTest01';
  const result = {
    id: 'DartTest01', title: 'Fixture bullseye', username: 'fixture',
    images: { fixed_width: { url: media + '/small.gif' }, original: { url: media + '/original.gif' } },
  };
  const headers = { 'Access-Control-Allow-Origin': '*' };
  let searchTerm: string | null = null;
  await page.route('https://media.giphy.com/**', route => route.fulfill({ headers, contentType: 'image/gif', body: gif }));
  await page.route('https://api.giphy.com/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/v1/gifs/search') {
      searchTerm = url.searchParams.get('q');
      await route.fulfill({ headers, json: { data: [result], pagination: { total_count: 1 } } });
    } else if (url.pathname === '/v1/gifs/DartTest01') {
      await route.fulfill({ headers, json: { data: result } });
    } else {
      await route.fulfill({ headers, status: 404 });
    }
  });
  await page.goto('/');
  const dialog = await openEffects(page);
  await dialog.getByRole('button', { name: 'Regel hinzufügen' }).click();
  await dialog.getByRole('button', { name: 'Bull', exact: true }).click();
  await checkEffectOption(dialog.getByRole('checkbox', { name: 'GIF / Video', exact: true }));
  await expect(dialog.getByLabel('Quelle für GIF / Video', { exact: true })).toHaveValue('giphy');
  await dialog.getByLabel('GIFs suchen', { exact: true }).fill('Bullseye');
  const thumbnail = dialog.getByRole('button', { name: 'Vorschau: Fixture bullseye' });
  await expect(thumbnail.getByRole('img')).toHaveAttribute('src', media + '/small.gif');
  expect(searchTerm).toBe('Bullseye');
  await thumbnail.click();
  await expect(dialog.getByRole('img', { name: 'Fixture bullseye' })).toHaveAttribute('src', media + '/original.gif');
  await dialog.getByRole('button', { name: 'Für diesen Treffer verwenden' }).click();
  await dialog.getByRole('button', { name: 'Vorschau', exact: true }).click();
  const inline = dialog.getByTestId('dart-effect-inline');
  await expect(inline).toBeVisible();
  await expect(page.getByTestId('dart-effect-overlay')).toHaveCount(0);
  await expect(inline).toHaveCount(0);

  const saved = page.waitForResponse(r => r.url().endsWith('/api/dartbrain/effects') && r.request().method() === 'PUT');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  expect((await saved).ok()).toBe(true);
  const settings = await (await page.request.get('/api/dartbrain/effects')).json();
  expect(settings.rules).toHaveLength(1);
  expect(settings.rules[0].match).toEqual({ kind: 'field', value: 'DB' });
  expect(settings.rules[0].visual).toEqual({ kind: 'giphy', id: 'DartTest01' });
});

test('swipes through saved GIPHY GIFs, previews the visible GIF and plays random match effects', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 820, height: 1180 });
  const media = 'https://media.giphy.com/media/';
  const makeGif = (id: string, title: string) => ({
    id, title, username: 'fixture',
    images: {
      fixed_width: { url: media + id + '/small.gif' },
      fixed_height_small_still: { url: media + id + '/still.gif' },
      original: { url: media + id + '/original.gif' },
    },
  });
  const gifs = [makeGif('DartA', 'Fixture first'), makeGif('DartB', 'Fixture second')];
  const headers = { 'Access-Control-Allow-Origin': '*' };
  await page.route(media + '**', route => route.fulfill({ headers, contentType: 'image/gif', body: gif }));
  await page.route('https://api.giphy.com/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/v1/gifs/search') {
      const data = gifs.filter(item => item.title.endsWith(url.searchParams.get('q') ?? ''));
      return route.fulfill({ headers, json: { data, pagination: { total_count: data.length } } });
    }
    if (url.pathname === '/v1/gifs') {
      const ids = url.searchParams.get('ids')?.split(',') ?? [];
      return route.fulfill({ headers, json: { data: gifs.filter(item => ids.includes(item.id)) } });
    }
    return route.fulfill({ headers, json: { data: gifs.find(item => url.pathname.endsWith('/' + item.id)) } });
  });

  await setupLocalMatch(page, ['Alice']);
  const dialog = await openEffects(page);
  await dialog.getByRole('button', { name: 'Regel hinzufügen' }).click();
  const picker = dialog.getByRole('group', { name: 'Dartfeld', exact: true });
  await picker.getByText('3×', { exact: true }).click();
  await picker.getByRole('button', { name: '20', exact: true }).click();
  await checkEffectOption(dialog.getByRole('checkbox', { name: 'GIF / Video', exact: true }));
  const query = dialog.getByLabel('GIFs suchen', { exact: true });
  for (const word of ['first', 'second']) {
    await query.fill(word);
    await dialog.getByRole('button', { name: 'Fixture ' + word + ' auswählen', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Fixture ' + word + ' abwählen', exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(query).toHaveValue('second');
  await expect(dialog.getByText('2 GIFs ausgewählt', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog.getByText('Treffer-Effekte gespeichert.')).toBeVisible();
  const { rules } = await (await page.request.get('/api/dartbrain/effects')).json();
  expect(rules[0].visual).toEqual({ kind: 'giphy', ids: ['DartA', 'DartB'] });

  await dialog.getByRole('button', { name: 'Zurück', exact: true }).click();
  await page.reload();
  const boardEffect = page.getByTestId('dart-effect-board');
  for (const [id, random] of [['DartA', 0], ['DartB', 0.9]] as const) {
    await page.evaluate(value => { Math.random = () => value; }, random);
    const original = page.waitForRequest(request => request.url() === media + id + '/original.gif');
    await Promise.all([clickT20(page), original, expect(boardEffect).toBeVisible()]);
    await expect(boardEffect).toHaveCount(0);
  }

  const reopened = await openEffects(page);
  const dots = reopened.getByRole('group', { name: 'GIF-Auswahl', exact: true });
  const first = dots.getByRole('button', { name: 'GIF 1 von 2', exact: true });
  const second = dots.getByRole('button', { name: 'GIF 2 von 2', exact: true });
  const gallery = reopened.locator('.effect-gif-viewport');
  await expect(first).toHaveAttribute('aria-current', 'page');
  await gallery.evaluate(element=>element.scrollIntoView({block:'center',inline:'nearest'}));
  if (process.env.E2E_CAPTURE_DASHBOARD) {
    await reopened.locator('.effect-rule').screenshot({ path: testInfo.outputPath('gif-gallery.png') });
  }
  const touch = await page.context().newCDPSession(page);
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const swipe = async (direction: 1 | -1) => {
    const bounds = (await gallery.boundingBox())!;
    const start = bounds.x + bounds.width * (direction === -1 ? .85 : .15);
    const y = bounds.y + bounds.height / 2;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: start, y }] });
    for (let step = 1; step <= 8; step++) {
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove', touchPoints: [{ x: start + direction * bounds.width * .7 * step / 8, y }],
      });
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await swipe(-1);
  await expect(second).toHaveAttribute('aria-current', 'page');
  await expect(reopened.getByRole('button', { name: 'Fixture second abspielen', exact: true })).toBeVisible();
  await swipe(1);
  await expect(first).toHaveAttribute('aria-current', 'page');
  await touch.detach();
  await second.click();
  await expect(second).toHaveAttribute('aria-current', 'page');

  await page.evaluate(() => { Math.random = () => 0; });
  const inline = reopened.getByTestId('dart-effect-inline');
  const chosen = page.waitForRequest(request => request.url() === media + 'DartB/original.gif');
  await Promise.all([
    reopened.getByRole('button', { name: 'Fixture second abspielen', exact: true }).click(),
    chosen,
    expect(inline).toBeVisible(),
  ]);
  await expect(inline).toHaveCount(0);
  const randomPreview = page.waitForRequest(request => request.url() === media + 'DartA/original.gif');
  await Promise.all([
    reopened.getByRole('button', { name: 'Vorschau', exact: true }).click(),
    randomPreview,
    expect(inline).toBeVisible(),
  ]);
  await first.click();
  await expect(first).toHaveAttribute('aria-current', 'page');
  await expect(inline).toHaveCount(0);
  await reopened.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
  await reopened.getByRole('button', { name: 'Fixture first aus der Regel entfernen', exact: true }).click();
  await expect(reopened.getByText('1 GIF ausgewählt', { exact: true })).toBeVisible();
  await reopened.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(reopened.getByText('Treffer-Effekte gespeichert.')).toBeVisible();
  const updated = await (await page.request.get('/api/dartbrain/effects')).json();
  expect(updated.rules[0].visual).toEqual({ kind: 'giphy', id: 'DartB' });
});

test('saves Double, Triple and multiple individual fields and confirms removal from the card', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/');
  let dialog = await openEffects(page);
  for (const [tab, choice] of [['2×', 'Alle Double'], ['3×', 'Alle Triple'], ['3×', '20']]) {
    await dialog.getByRole('button', { name: 'Regel hinzufügen' }).click();
    const picker = dialog.getByRole('group', { name: 'Dartfeld', exact: true });
    await picker.getByText(tab, { exact: true }).click();
    const selected = dialog.getByRole('button', { name: choice, exact: true });
    await selected.click();
    await expect(selected).toHaveAttribute('aria-pressed', 'true');
    if (choice === '20') {
      await picker.getByText('1×', { exact: true }).click();
      await expect(selected).toHaveAttribute('aria-pressed', 'false');
      await picker.getByRole('button', { name: '19', exact: true }).click();
      await picker.getByText('2×', { exact: true }).click();
      await picker.getByRole('button', { name: '18', exact: true }).click();
      const bull = picker.getByRole('button', { name: 'Bull', exact: true });
      await bull.click();
      await bull.click();
      await expect(bull).toHaveAttribute('aria-pressed', 'false');
      await picker.getByText('3×', { exact: true }).click();
      await expect(selected).toHaveAttribute('aria-pressed', 'true');
    }
    await checkEffectOption(dialog.getByRole('checkbox', { name: 'Sound', exact: true }));
    await dialog.getByLabel('Quelle für Sound', { exact: true }).selectOption('upload');
    await dialog.getByLabel('Sound hochladen', { exact: true }).setInputFiles({
      name: 'sound.wav', mimeType: 'audio/wav', buffer: threeSecondWav(),
    });
    await expect(dialog.getByText('Sound ist hinterlegt.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Fertig', exact: true }).click();
  }
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog.getByText('Treffer-Effekte gespeichert.')).toBeVisible();
  const selectors = async () => {
    const { rules } = await (await page.request.get('/api/dartbrain/effects')).json();
    return rules.map((rule: { match: unknown }) => rule.match);
  };
  const groups = [{ kind: 'ring', value: 'D' }, { kind: 'ring', value: 'T' }];
  expect(await selectors()).toEqual([...groups, { kind: 'fields', value: ['T20', 'S19', 'D18'] }]);

  await page.reload();
  dialog = await openEffects(page);
  const card = dialog.locator('.effect-rule[aria-label="Regel 3"]');
  await expect(card.getByText('T20, S19, D18', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
  const selection = card.getByRole('group', { name: 'Ausgewählte Dartfelder' });
  await expect(selection.getByRole('button')).toHaveCount(3);
  await selection.getByRole('button', { name: 'S19 abwählen' }).click();
  await expect(selection.getByRole('button')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Fertig', exact: true }).click();
  const trash = dialog.getByRole('button', { name: 'Regel „T20, D18“ löschen', exact: true });
  const confirm = page.getByRole('dialog', { name: 'Regel „T20, D18“ löschen?' });
  await trash.click();
  await confirm.getByRole('button', { name: 'Nein', exact: true }).click();
  await expect(trash).toBeVisible();
  await trash.click();
  await confirm.getByRole('button', { name: 'Ja, löschen', exact: true }).click();
  await expect(trash).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog.getByText('Treffer-Effekte gespeichert.')).toBeVisible();
  expect(await selectors()).toEqual(groups);
});
