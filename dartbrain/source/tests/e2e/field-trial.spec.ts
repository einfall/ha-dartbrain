import { expect, type Page } from '@playwright/test';
import { test, operatorKey } from './dartbrain-fixtures';
import { setupLocalMatch } from './appHelpers';

async function openTrial(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Erkennung & Trainingsbilder' }).click();
  const dialog = page.getByRole('dialog', { name: 'Erkennung & Trainingsbilder' });
  if (await dialog.getByLabel(/^Betreiberschlüssel/).isVisible()) {
    await dialog.getByLabel(/^Betreiberschlüssel/).fill(operatorKey);
    await dialog.getByRole('button', { name: 'Entsperren' }).click();
  }
  await dialog.getByRole('button', { name: '100-Wurf-Praxistest' }).click();
  return dialog;
}

test('records physical throws independently including missed and extra detections, and exports the original observations', async ({ page }) => {
  await setupLocalMatch(page, ['Ronja'], 301);
  let dialog = await openTrial(page);
  for (const [actual, detected] of [['T20', 'T20'], ['S20', 'UNSEEN'], ['D16', 'S16']]) {
    await dialog.getByLabel('Tatsächlich getroffen').selectOption(actual);
    await dialog.getByLabel('Erste Kameraanzeige').selectOption(detected);
    if (actual === 'S20') await dialog.getByLabel('Spitze verdeckt').check();
    if (actual === 'D16') {
      await dialog.getByLabel('Am Draht').check();
      await dialog.getByLabel('Zusätzliche Zählungen der Kamera').fill('1');
    }
    await dialog.getByRole('button', { name: 'Testwurf speichern' }).click();
    await expect(dialog.getByLabel('Tatsächlich getroffen')).toHaveValue('');
  }
  const totals = '3/100 Würfe · 1 richtig · 1 falsch gewertet · 1 übersehen · 1 zusätzliche Zählung';
  await expect(dialog.getByRole('status')).toContainText(totals);
  await page.reload();
  dialog = await openTrial(page);
  await expect(dialog.getByRole('status')).toContainText(totals);
  const download = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'Messreihe als CSV' }).click();
  const stream = await (await download).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks).toString('utf8')).toContain('2;S20;Übersehen;Übersehen;0;Nein;Ja\r\n3;D16;S16;Falsches Feld;1;Ja;Nein');
  await dialog.getByLabel('Eintrag bearbeiten').selectOption('2');
  await dialog.getByLabel('Tatsächlich getroffen').selectOption('S16');
  await dialog.getByRole('button', { name: 'Testwurf aktualisieren' }).click();
  await expect(dialog.getByRole('status')).toContainText('3/100 Würfe · 2 richtig');
  await dialog.getByRole('button', { name: 'Neue Messreihe' }).click();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dialog.getByRole('status')).toContainText('3/100');
});

test('closes a complete 100-throw trial, permits a correction and starts the next only after confirmation', async ({ page }) => {
  test.setTimeout(120_000);
  await setupLocalMatch(page, ['Lena'], 301);
  const dialog = await openTrial(page);
  const actual = dialog.getByLabel('Tatsächlich getroffen');
  const detected = dialog.getByLabel('Erste Kameraanzeige');
  const add = dialog.getByRole('button', { name: 'Testwurf speichern' });
  for (let i = 1; i <= 100; i++) {
    const hit = 'S' + (1 + ((i - 1) % 20));
    await actual.selectOption(hit);
    await detected.selectOption(hit);
    await add.click();
    await expect(dialog.getByRole('status')).toContainText(i + '/100 Würfe');
  }
  await expect(add).toHaveCount(0);
  await expect(dialog.getByRole('status')).toContainText('100/100 Würfe · 100 richtig');
  await dialog.getByLabel('Eintrag bearbeiten').selectOption('99');
  await detected.selectOption('UNSEEN');
  await dialog.getByRole('button', { name: 'Testwurf aktualisieren' }).click();
  await expect(dialog.getByRole('status')).toContainText('100/100 Würfe · 99 richtig · 0 falsch gewertet · 1 übersehen');
  await dialog.getByRole('button', { name: 'Neue Messreihe' }).click();
  await dialog.getByRole('button', { name: 'Messreihe zurücksetzen' }).click();
  await expect(dialog.getByRole('status')).toContainText('0/100 Würfe');
  await expect(add).toBeDisabled();
});
