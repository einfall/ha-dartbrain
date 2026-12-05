import { expect } from '@playwright/test';
import { test } from './dartbrain-fixtures';
import {openCameraMenu,closeCameraMenu} from './cameraMenuHelpers';
import {addOnlinePlayer} from './onlineLobbyHelpers';

test('a local camera session closes on entry to a one-player online match', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('Camera permission declined', 'NotAllowedError');
    };
  });
  await page.goto('/?e2e=1');
  const startCamera = 'USB-Kamera auf diesem Gerät verwenden';
  const panel = page.getByTestId('ipad-camera-panel');
  await (await openCameraMenu(page)).getByRole('button', { name: startCamera,exact:true }).click();
  // The scorer runtime is intentionally hidden; all controls now live in the device tab.
  await expect(panel).toHaveCount(1);
  await page.evaluate(()=>(window as unknown as {__ws:{send(message:object):void}}).__ws.send({
    type:'create_lobby',acceptsJoins:true,
  }));
  // This assertion runs in the same document, before navigation could itself unmount the camera.
  await expect(panel).toHaveCount(0);
  await closeCameraMenu(page);
  const lobbyId=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('dartbrain_reconnect')!).lobbyId as string);
  await page.goto('/lobby/'+lobbyId);
  await addOnlinePlayer(page,'Ben');
  await page.getByRole('button', { name: 'Start Match',exact:true }).click();
  await page.waitForURL('**/match/**');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Weiter',exact:true })).toBeVisible();
  const menu=await openCameraMenu(page);
  await expect(menu.getByRole('button', { name: 'Gerät verbinden',exact:true })).toBeVisible();
  await expect(menu.getByRole('tab',{name:'Dieses Gerät',exact:true})).toHaveCount(0);
  await expect(panel).toHaveCount(0);
});
