import { expect, test } from '@playwright/test';
import { WebSocket } from 'ws';
import type { ServerMessage } from '../../src/shared/protocol';
import { pairingCode, setupLocalMatch } from './appHelpers';
import { closeCameraMenu, openCameraMenu } from './cameraMenuHelpers';

test('a camera error opens manual entry and a recovered camera waits for explicit resumption', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.addInitScript(() => localStorage.setItem('dartbrain.play.advance', 'off'));
  await setupLocalMatch(page, ['Ben'], 501);
  const menu = await openCameraMenu(page);
  await menu.getByRole('button', { name: 'Gerät verbinden', exact: true }).click();
  const code = (await pairingCode(page).textContent())!.trim();

  const url = new URL('/ws', baseURL);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const camera = new WebSocket(url);
  const states: Extract<ServerMessage, { type: 'scorer_state' }>[] = [];
  camera.on('message', data => {
    const message = JSON.parse(data.toString()) as ServerMessage;
    if (message.type === 'scorer_state') states.push(message);
  });
  const send = (message: object) => camera.send(JSON.stringify(message));
  const reportCamera = async (active: boolean, error?: string) => {
    const before = states.length;
    send({ type: 'scorer_camera', active, error });
    await expect.poll(() => states.length).toBeGreaterThan(before);
  };
  const reportTip = () => send({ type: 'scorer_tips', tips: [{ x: 500000, y: 726000, confidence: 0.99 }] });
  try {
    await new Promise<void>((resolve, reject) => {
      camera.once('open', resolve);
      camera.once('error', reject);
    });
    send({ type: 'scorer_pair', code });
    await expect.poll(() => states.at(-1)?.scoring).toBe(true);
    await closeCameraMenu(page);
    await reportCamera(false, 'Testkamera unterbrochen');
    const alert = page.getByRole('alert').filter({ hasText: 'Testkamera unterbrochen' });
    await alert.getByRole('button', { name: 'Manuell werten' }).click();
    const picker = page.getByRole('dialog', { name: 'Ben · Dart 1', exact: true });
    await expect(picker).toBeVisible();
    await expect(picker.locator('.dart-score-dialog__identity .profile-avatar')).toBeVisible();
    await picker.getByRole('button', { name: '20', exact: true }).click();
    await picker.getByRole('button', { name: '20 Punkte bestätigen' }).click();
    await expect(page.getByTestId('visit-total')).toHaveText('20');
    await expect(page.getByText('Kamera-Wertung pausiert')).toBeVisible();

    await reportCamera(true);
    reportTip();
    await reportCamera(true);
    await expect(page.getByTestId('visit-total')).toHaveText('20');
    const resume = page.getByRole('button', { name: 'Kamera-Wertung fortsetzen' });
    await expect(resume).toBeDisabled();
    await page.getByRole('button', { name: 'Weiter' }).click();
    await expect(page.getByTestId('visit-total')).toHaveText('0');
    await page.reload();
    await expect(page.getByText('Kamera-Wertung pausiert')).toBeVisible();
    await resume.click();
    await expect(page.getByText('Kamera-Wertung pausiert')).toHaveCount(0);
    reportTip();
    await reportCamera(true);
    await expect(page.getByTestId('visit-total')).toHaveText('0');
    send({ type: 'scorer_tips', tips: [] });
    await expect.poll(() => states.at(-1)?.awaitingBoardClear).toBe(false);
    reportTip();
    await expect(page.getByTestId('visit-total')).toHaveText('60');
  } finally {
    camera.close();
  }
});
