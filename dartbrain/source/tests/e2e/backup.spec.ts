import { expect, type Page } from '@playwright/test';
import { makeBackupArchive, openBackupArchive } from '../../src/client/components/dartbrain/backupArchive';
import { operatorKey, test } from './dartbrain-fixtures';
import { clickS20, setupLocalMatch } from './appHelpers';

async function openBackup(page: Page) {
  // The key belongs only to the isolated fixture server, never to the live app.
  await page.setExtraHTTPHeaders({ Authorization: 'Bearer ' + operatorKey });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Einstellungen', exact: true }) });
  await dialog.getByRole('tab', { name: 'Sicherung', exact: true }).click();
  return dialog;
}

test('exports every profile and previews older, newer and skipped profiles without leaving the game', async ({ page }) => {
  await setupLocalMatch(page, ['Ronja'], 301);
  await clickS20(page);
  const gameUrl = page.url();
  const names = ['Ben', 'Hanna', 'Tom'];
  for (const name of names) {
    const response = await page.request.post('/api/dartbrain/profiles', { data: { name, avatarId: null } });
    expect(response.ok()).toBe(true);
  }
  const dialog = await openBackup(page);
  await dialog.getByRole('button', { name: 'Sicherung erstellen' }).click();
  const download = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'ZIP-Datei herunterladen' }).click();
  const chunks: Buffer[] = [];
  const stream = await (await download).createReadStream();
  if (!stream) throw new Error('Sicherungsdatei fehlt');
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const { backup } = await openBackupArchive(new Blob([Uint8Array.from(Buffer.concat(chunks))]));
  if (backup.version !== 3) throw new Error('ZIP-Manifest fehlt');
  expect(backup.profiles.map(p => p.name).sort()).toEqual([...names, 'Ronja'].sort());
  expect(backup.browserSettings).toBeDefined();

  const ben = backup.profiles.find(p => p.name === 'Ben')!;
  const hanna = backup.profiles.find(p => p.name === 'Hanna')!;
  const tom = backup.profiles.find(p => p.name === 'Tom')!;
  const changedLocal = await page.request.put('/api/dartbrain/profiles/' + hanna.id,
    { data: { name: 'Hanna lokal', avatarId: null } });
  expect(changedLocal.ok()).toBe(true);
  backup.exportedAt = Date.now();
  ben.name = 'Ben aktualisiert';
  ben.modifiedAt = backup.exportedAt;
  tom.name = 'Tom aktualisiert';
  tom.modifiedAt = backup.exportedAt;

  const updated = await makeBackupArchive(backup, () => { throw new Error('Unexpected asset'); });
  await dialog.getByLabel('Sicherungsdatei auswählen').setInputFiles({
    name: 'zweites-dartboard.zip', mimeType: 'application/zip', buffer: Buffer.from(await updated.arrayBuffer()),
  });
  const newer = dialog.getByLabel('Profil importieren: Ben aktualisiert', { exact: true });
  await expect(newer).toBeChecked();
  await dialog.getByLabel('Profil importieren: Hanna', { exact: true }).uncheck();
  await dialog.getByLabel('Profil importieren: Ronja', { exact: true }).uncheck();
  await dialog.getByLabel('Profil importieren: Tom aktualisiert', { exact: true }).uncheck();
  await expect(dialog.getByRole('button', { name: 'Auswahl importieren' })).toBeDisabled();
  await dialog.getByLabel('Überschreiben der ausgewählten Profile und ihres Spielverlaufs bestätigen').check();
  const existing = await (await page.request.get('/api/dartbrain/profiles')).json();
  expect(existing.map((p: { name: string }) => p.name).sort()).toEqual(['Ben', 'Hanna lokal', 'Ronja', 'Tom']);
  await dialog.getByRole('button', { name: 'Auswahl importieren' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Import abgeschlossen' })).toContainText('Import abgeschlossen');
  const imported = await (await page.request.get('/api/dartbrain/profiles')).json();
  expect(imported.map((p: { name: string }) => p.name).sort()).toEqual(['Ben aktualisiert', 'Hanna lokal', 'Ronja', 'Tom']);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(gameUrl);
  await expect(page.locator('[data-visit-slot]').first()).toContainText('S20');
});

test('restores a legacy JSON from another display, keeping or explicitly moving each integration', async ({ page, browser, baseURL }) => {
  const a = await browser.newContext({ baseURL });
  const auth = { Authorization: 'Bearer ' + operatorKey };
  try {
    await a.request.get('/api/dartbrain/mqtt', { headers: auth });
    expect((await a.request.put('/api/dartbrain/board-name', { headers: auth, data: { name: 'iPad am Board' } })).ok()).toBe(true);
    const mqtt = { enabled: false, tls: false, host: '', port: 1883, username: '', topic: 'dartbrain/wurf', visitTopic: '' };
    expect((await a.request.put('/api/dartbrain/mqtt', { headers: auth, data: mqtt })).ok()).toBe(true);
    expect((await a.request.put('/api/dartbrain/training', { headers: auth, data: { enabled: true } })).ok()).toBe(true);
    const legacy = await (await a.request.get('/api/dartbrain/backup', { headers: auth })).json();
    expect(legacy.version).toBe(1);
    await setupLocalMatch(page, ['Ben'], 301);
    const dialog = await openBackup(page);
    expect((await page.request.put('/api/dartbrain/board-name', { headers: auth, data: { name: 'PC im Büro' } })).ok()).toBe(true);
    const file = { name: 'frühere-sicherung.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(legacy)) };
    for (const transfer of [false, true]) {
      await dialog.getByLabel('Sicherungsdatei auswählen').setInputFiles(file);
      await dialog.getByLabel('Einstellungen übernehmen', { exact: true }).check();
      await expect(dialog.getByText('MQTT · Zugeordnet: iPad am Board')).toBeVisible();
      const target = dialog.getByLabel('Spielanzeige für Trainingsbilder');
      expect(await target.locator('option[value="this"]').textContent()).toContain('PC im Büro');
      await expect(target).toHaveValue('keep');
      if (transfer) await target.selectOption('this');
      await dialog.getByRole('button', { name: 'Auswahl importieren' }).click();
      await expect(dialog.getByRole('status').filter({ hasText: 'Import abgeschlossen' })).toContainText('Import abgeschlossen');
      const binding = async (route: string, request: Page['request']) =>
        (await (await request.get('/api/dartbrain/' + route, { headers: auth })).json()).binding;
      expect(await binding('mqtt', a.request)).toBe('this');
      expect(await binding('mqtt', page.request)).toBe('other');
      expect(await binding('training', a.request)).toBe(transfer ? 'other' : 'this');
      expect(await binding('training', page.request)).toBe(transfer ? 'this' : 'other');
    }
  } finally { await a.close(); }
});


test('selects individual export profiles, shows file information, and overwrites a same-name import without duplicating it', async ({ page }, testInfo) => {
  await setupLocalMatch(page, ['Gast'], 301);
  const ben = await (await page.request.post('/api/dartbrain/profiles', { data: { name: 'Ben', avatarId: '1' } })).json();
  await page.request.post('/api/dartbrain/profiles', { data: { name: 'Hanna', avatarId: '2' } });
  const dialog = await openBackup(page);
  await dialog.getByLabel('Treffer-Effekte exportieren', { exact: true }).uncheck();
  await dialog.getByLabel('Einstellungen exportieren', { exact: true }).uncheck();
  await dialog.getByLabel('Alle Profile exportieren', { exact: true }).uncheck();
  await dialog.getByLabel('Profil exportieren: Ben', { exact: true }).check();
  await expect(dialog.getByText('Exportauswahl:', { exact: false })).toContainText('1 von 3 Profilen');
  await dialog.getByRole('button', { name: 'Sicherung erstellen' }).click();
  await expect(dialog.getByText('Export erstellt:', { exact: false })).toContainText('KiB');
  await dialog.screenshot({ path: testInfo.outputPath('export-selection.png') });
  const download = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'ZIP-Datei herunterladen' }).click();
  const stream = await (await download).createReadStream();
  if (!stream) throw new Error('Sicherungsdatei fehlt');
  const chunks: Buffer[] = []; for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const { backup } = await openBackupArchive(new Blob([Uint8Array.from(Buffer.concat(chunks))]));
  expect(backup).toMatchObject({ version: 3, sections: { settings: false, effects: false }, settings: {}, assets: [] });
  expect(backup.browserSettings).toBeUndefined();
  backup.profiles[0].id = '11111111-2222-4444-aaaa-000000000000';
  backup.profiles[0].avatarId = '3';
  const updated = await makeBackupArchive(backup as Extract<typeof backup, {version: 2 | 3}>, async () => { throw new Error('No media'); });
  await dialog.getByLabel('Sicherungsdatei auswählen').setInputFiles({ name: 'nur-ben.zip', mimeType: 'application/zip', buffer: Buffer.from(await updated.arrayBuffer()) });
  await expect(dialog.getByText('Dateigröße:', { exact: false })).toContainText('Erstellt:');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog.getByText('Überschreibt „Ben“', { exact: false })).toBeVisible();
  await dialog.getByText('Importvorschau · nur-ben.zip').scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: testInfo.outputPath('import-selection.png') });
  const apply = dialog.getByRole('button', { name: 'Auswahl importieren' });
  await expect(apply).toBeDisabled();
  await dialog.getByLabel('Überschreiben der ausgewählten Profile und ihres Spielverlaufs bestätigen').check();
  await apply.click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Import abgeschlossen' })).toContainText('überschrieben: 1');
  const profiles = await (await page.request.get('/api/dartbrain/profiles')).json();
  expect(profiles).toHaveLength(3);
  expect(profiles.find((p: { id: string }) => p.id === ben.id)).toMatchObject({ name: 'Ben', avatarId: '3' });
  expect(profiles.find((p: {name: string}) => p.name === 'Hanna')).toMatchObject({avatarId:'2'});
});
