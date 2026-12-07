import {expect,type Browser,type BrowserContext,type Locator,type Page} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
import {operatorKey,test} from './dartbrain-fixtures';
import {openCameraMenu} from './cameraMenuHelpers';
import {installFakeCamera,showScene} from './fakeCamera';
import {pairingCode,renameScorerDevice,setSwitch,skipOnboarding,startScorerCamera,openScorerSettings,closeScorerSettings,selectLocalSetting} from './appHelpers';

// Private fixture server and test photographs only. No household cameras or games are controlled.
test.use({mediaEnabled:true,viewport:{width:1024,height:768},hasTouch:true});
const SCENES={empty:fileURLToPath(new URL('../media/board-empty.jpg',import.meta.url)),darts:fileURLToPath(new URL('../media/board-three-darts.jpg',import.meta.url))};
const USB='USB Board';

async function selectCamera(page:Page,name:string){
 await page.getByRole('button',{name:'Ansicht wählen',exact:true}).click();
 await page.getByRole('menuitem',{name,exact:true}).click();
 if(name==='Grafik'){await expect(page.getByTestId('selected-camera-name')).toHaveText('Grafische Scheibe');return;}
 await expect(page.getByTestId('selected-camera-name')).toContainText(name);
}
async function openSettings(page:Page,name:string,allowFallback=false){
 await selectCamera(page,name);
 if(name===USB){
  const preview=page.locator('[data-grid-item="board"] video');await expect(preview).toBeVisible();
  await expect.poll(()=>preview.evaluate((video:HTMLVideoElement)=>(video.srcObject as MediaStream|null)?.getVideoTracks().find(track=>track.readyState==='live')?.label)).toBe(USB);
 }else if(!allowFallback){
  const live=page.getByTestId('live-board-feed'),photo=page.getByTestId('remote-board-preview'),native=page.getByTestId('native-board-video');
  await expect(live.or(photo).or(native).first()).toBeVisible({timeout:20000});
  if(await live.isVisible()){
   await expect(live).toHaveAttribute('aria-label','Live board video: '+name);
   await expect.poll(()=>live.locator('canvas').evaluate((canvas:HTMLCanvasElement)=>canvas.width>1&&canvas.height>1&&canvas.getContext('2d')!.getImageData(0,0,1,1).data[3]>0)).toBe(true);
  }
 }
 await page.getByRole('button',{name:'Kameras',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Kameras',exact:true});
 await expect(dialog.getByRole('tab',{name:name,exact:true})).toHaveAttribute('aria-selected','true');
 await expect(dialog).toBeVisible();
 await expect(dialog.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toBeEnabled({timeout:15000});
 return dialog;
}
async function closeSettings(dialog:Locator){
 await dialog.getByRole('button',{name:'Kameras schließen',exact:true}).click();
 await expect(dialog).toBeHidden();
}
async function previewVisible(dialog:Locator){
 const preview=await dialog.getByTestId('camera-settings-preview').boundingBox();
 const modal=await dialog.boundingBox();const header=await dialog.getByRole('banner').boundingBox();
 if(!preview||!modal||!header)throw new Error('Named camera settings and its preview must be visible');
 const height=await dialog.page().evaluate(()=>window.innerHeight);
 expect(Math.abs(preview.width-preview.height)).toBeLessThan(2);
 expect(preview.y).toBeGreaterThanOrEqual(header.y+header.height-2);
 expect(preview.y+preview.height).toBeLessThanOrEqual(Math.min(modal.y+modal.height,height)+2);
 expect(preview.x).toBeGreaterThanOrEqual(modal.x-2);
 expect(preview.x+preview.width).toBeLessThanOrEqual(modal.x+modal.width+2);
}
async function adjust(dialog:Locator,label:string,direction:'ArrowRight'|'ArrowLeft',value:number){
 const slider=dialog.getByRole('slider',{name:label,exact:true});
 await expect(slider).toBeEnabled({timeout:15000});
 await slider.press(direction);
 await expect.poll(async()=>Number(await slider.getAttribute('aria-valuenow'))).toBeCloseTo(value,4);
 await previewVisible(dialog);
}
async function boardHeaderLayout(page:Page){
 const actions=await page.locator('.board-camera-picker__actions').boundingBox();
 const view=await page.getByRole('button',{name:'Ansicht wählen',exact:true}).boundingBox();
 const camera=await page.getByRole('button',{name:'Kameras',exact:true}).boundingBox();
 const name=await page.getByTestId('selected-camera-name').boundingBox();
 if(!actions||!view||!camera||!name)throw new Error('Board header controls missing');
 expect(camera.x).toBeGreaterThanOrEqual(view.x+view.width-1);
 expect(name.y).toBeGreaterThanOrEqual(actions.y+actions.height-1);
 expect(Math.abs(name.x+name.width-camera.x-camera.width)).toBeLessThan(3);
}
async function globalShareAboveTabs(dialog:Locator){
 const share=dialog.getByRole('switch',{name:/^Kamerabilder im Spiel teilen/});
 await expect(share).toHaveCount(1);
 const shareBox=await share.boundingBox(),tabs=await dialog.getByRole('tablist',{name:'Kamerageräte',exact:true}).boundingBox();
 if(!shareBox||!tabs)throw new Error('Shared switch or device tabs missing');
 expect(shareBox.y+shareBox.height).toBeLessThanOrEqual(tabs.y);
}
async function lens(dialog:Locator,value:number,source?:Page,player?:Page){
 await dialog.getByRole('button',{name:'Kalibrieren',exact:true}).click();
 const slider=dialog.getByRole('slider',{name:'Linsenkorrektur',exact:true});
 await expect(slider).toBeEnabled({timeout:20000});
 const magnifier=dialog.getByTestId('camera-settings-preview');
 await magnifier.press('Enter');await expect(magnifier).toHaveAttribute('data-magnified','true');
 await magnifier.press('Enter');await expect(magnifier).toHaveAttribute('data-magnified','false');
 if(source&&player){
  const before=await player.locator('[data-visit-slot]').allTextContents();
  await showScene(source,'darts');
  await dialog.getByRole('button',{name:'Bild aktualisieren',exact:true}).click();
  await expect(slider).toBeEnabled({timeout:20000});
  expect(await player.locator('[data-visit-slot]').allTextContents()).toEqual(before);
  await showScene(source,'empty');
 }
 const direction=value<0?'ArrowLeft':'ArrowRight';
 for(let n=1;n<=Math.abs(value);n++)await adjust(dialog,'Linsenkorrektur',direction,Math.sign(value)*n);
 await dialog.getByRole('button',{name:'Speichern',exact:true}).click();
 await expect(dialog.getByRole('button',{name:'Kalibrieren',exact:true})).toBeVisible();
}
async function readLens(dialog:Locator,value:number){
 await dialog.getByRole('button',{name:'Kalibrieren',exact:true}).click();
 const slider=dialog.getByRole('slider',{name:'Linsenkorrektur',exact:true});
 await expect(slider).toBeEnabled({timeout:20000});
 await expect.poll(async()=>Number(await slider.getAttribute('aria-valuenow'))).toBe(value);
 await adjust(dialog,'Linsenkorrektur','ArrowRight',value+1);
 await dialog.getByRole('button',{name:'Abbrechen',exact:true}).click();
 await expect(dialog.getByText('Gespeicherte Linsenkorrektur: '+value,{exact:true})).toBeVisible();
}
async function addPhone(browser:Browser,page:Page,baseURL:string,name:string,withoutEncoder=false){
 const context=await browser.newContext({baseURL,permissions:['camera'],userAgent:name.startsWith('Android')
  ?'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36'
  :'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'});
 if(withoutEncoder)await context.addInitScript(()=>{
  Object.defineProperty(globalThis,'VideoEncoder',{value:undefined,configurable:true});
  const state=window as unknown as {__clearStates:Array<{waiting:boolean;cameras:number}>;__cameraBytes:number};state.__clearStates=[];state.__cameraBytes=0;
  const Base=WebSocket;window.WebSocket=class extends Base{
   constructor(url:string|URL,protocols?:string|string[]){super(url,protocols);this.addEventListener('message',event=>{try{const message=JSON.parse(event.data);if(message.type==='scorer_state')state.__clearStates.push({waiting:!!message.awaitingBoardClear,cameras:message.cameras});}catch{}});}
   send(data:Parameters<WebSocket['send']>[0]){if(typeof data==='string'){try{if(JSON.parse(data).type==='camera_control_result')state.__cameraBytes=Math.max(state.__cameraBytes,new TextEncoder().encode(data).length);}catch{}}super.send(data);}
  };
 });
 await skipOnboarding(context);const phone=await context.newPage();
 await installFakeCamera(phone,SCENES);await phone.goto('/scorer?e2e=1');
 await page.getByRole('button',{name:/^Kameras/}).first().click();
 await page.getByRole('dialog',{name:'Kameras',exact:true}).getByRole('button',{name:'Gerät verbinden',exact:true}).click();
 await phone.getByPlaceholder('CODE').fill((await pairingCode(page).innerText()).trim());
 await phone.getByRole('button',{name:'Pair',exact:true}).click();
 await expect(phone.getByTestId('scorer-status')).toHaveText('Scoring for a player');
 await renameScorerDevice(phone,name);
 await page.keyboard.press('Escape');
 await startScorerCamera(phone);
 await expect(phone.getByTestId('frame-info')).toContainText('0 tips',{timeout:20000});
 return {context,page:phone};
}
async function startUsbMatch(page:Page,context:BrowserContext){
 await context.grantPermissions(['camera']);
 await page.addInitScript(()=>localStorage.setItem('dartbrain.play.advance','off'));
 await installFakeCamera(page,SCENES,{devices:[{deviceId:'tablet-camera',label:'Tablet camera'},{deviceId:'board-usb',label:USB}]});
 expect((await page.request.post('/api/dartbrain/profiles',{data:{name:'Ben',avatarId:null}})).ok()).toBe(true);
 await page.goto('/');
 const cameras=await openCameraMenu(page);
 await cameras.getByRole('button',{name:'USB-Kamera auf diesem Gerät verwenden',exact:true}).click();
 await expect(cameras.getByLabel('Kamera auf diesem Gerät',{exact:true})).toBeEnabled({timeout:30000});
 await expect(cameras.getByLabel('Kamera auf diesem Gerät',{exact:true})).toHaveValue('');
 await cameras.getByLabel('Kamera auf diesem Gerät',{exact:true}).selectOption({label:USB});
 await expect.poll(()=>page.getByTestId('ipad-camera-preview').evaluate((video:HTMLVideoElement)=>
  (video.srcObject as MediaStream|null)?.getVideoTracks().find(track=>track.readyState==='live')?.label),{timeout:30000}).toBe(USB);
 await closeSettings(cameras);
 await page.getByRole('button',{name:'Spielen',exact:true}).click();
 await page.getByRole('group',{name:'Spieler auswählen'}).getByRole('button',{name:'Ben',exact:true}).click();
 await selectLocalSetting(page, 'Startpunktzahl', '301');
 await page.getByRole('button',{name:'Spiel erstellen',exact:true}).click();
 await page.waitForURL('**/match/**');
 await expect(page.locator('.top-bar').getByRole('button',{name:'Kameras',exact:true})).toHaveCount(0);
 await expect(page.locator('[data-grid-item="board"]').getByRole('button',{name:'Kameras',exact:true})).toHaveCount(1);
}

async function openModelSettings(page: Page) {
  await page.getByRole('button', { name: /^(Einstellungen|Settings)$/ }).click();
  const settings = page.getByTestId('dartbrain-settings-page');
  await settings.getByRole('tab', { name: 'Modell', exact: true }).click();
  return settings;
}

const localModelFixtures = [
  { value: 'dart_sense', label: 'Dart Sense · ONNX', path: process.env.DARTBRAIN_E2E_DART_SENSE_ONNX },
  { value: 'deepdarts_d2', label: 'DeepDarts D2 · TFLite', path: process.env.DARTBRAIN_E2E_DEEPDARTS_D2_TFLITE },
  { value: 'deepdarts_d1', label: 'DeepDarts D1 · TFLite', path: process.env.DARTBRAIN_E2E_DEEPDARTS_D1_TFLITE },
];

test('rejects an invalid local model before it can become a camera detector', async ({ page, context }) => {
  test.setTimeout(75_000);
  await page.goto('/');
  const settings = await openModelSettings(page);
  const chooserPromise = page.waitForEvent('filechooser');
  await settings.getByRole('button', { name: 'DeepDarts D2 · TFLite importieren', exact: true }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name: 'invalid.tflite', mimeType: 'application/octet-stream', buffer: Buffer.from('invalid model') });
  await expect(settings.getByRole('alert')).toContainText('dokumentierten DeepDarts-Version');
  await expect(settings.getByRole('button', { name: 'DeepDarts D2 · TFLite entfernen', exact: true })).toHaveCount(0);

  await startUsbMatch(page, context);
  const menu = await openCameraMenu(page);
  const choice = menu.getByLabel('Spitzendetektor dieser Kamera');
  await expect(choice).toHaveValue('dartbrain');
  await expect(choice.locator('option[value="deepdarts_d2"]:not(:disabled)')).toHaveCount(0);
});

for (const model of localModelFixtures) {
  test(`imports ${model.label} and activates it for the USB camera`, async ({ page, context, baseURL }) => {
    test.skip(!model.path, `Set the matching DARTBRAIN_E2E_* model path for ${model.label}.`);
    test.setTimeout(180_000);
    const file = model.path!;
    expect(existsSync(file), 'The configured test artifact must exist').toBe(true);
    const externalModelRequests: string[] = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && url.origin !== new URL(baseURL!).origin
        && /\.(?:onnx|tflite|wasm)(?:$|\?)/i.test(url.pathname + url.search)) externalModelRequests.push(url.pathname);
    });
    await page.goto('/');
    const settings = await openModelSettings(page);
    const chooserPromise = page.waitForEvent('filechooser');
    await settings.getByRole('button', { name: `${model.label} importieren`, exact: true }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles(file);
    const remove = settings.getByRole('button', { name: `${model.label} entfernen`, exact: true });
    await expect(remove).toBeVisible({ timeout: 45_000 });

    await startUsbMatch(page, context);
    const menu = await openCameraMenu(page);
    await menu.getByLabel('Spitzendetektor dieser Kamera').selectOption(model.value);
    await expect(menu.getByText(`Aktiv: ${model.label}`, { exact: true })).toBeVisible({ timeout: 65_000 });
    await closeSettings(menu);
    await expect(page.getByTestId('visit-total')).toHaveText('0');
    await page.reload();

    const reopened = await openCameraMenu(page);
    await expect(reopened.getByLabel('Spitzendetektor dieser Kamera')).toHaveValue(model.value);
    await expect(reopened.getByText(`Aktiv: ${model.label}`, { exact: true })).toBeVisible({ timeout: 65_000 });
    await closeSettings(reopened);
    await expect(page.getByTestId('visit-total')).toHaveText('0');

    // Removing a file must return the remembered camera to the working built-in detector.
    if (model.value === 'dart_sense') {
      const currentSettings = await openModelSettings(page);
      await currentSettings.getByRole('button', { name: `${model.label} entfernen`, exact: true }).click();
      await expect(currentSettings.getByRole('button', { name: `${model.label} importieren`, exact: true })).toBeVisible();
      await currentSettings.getByRole('button', { name: 'Zurück', exact: true }).click();
      const fallback = await openCameraMenu(page);
      await expect(fallback.getByText(/^Aktiv: DartBrain 960/)).toBeVisible({ timeout: 65_000 });
      await closeSettings(fallback);
    }
    await showScene(page, 'darts');
    await expect(page.getByTestId('visit-total')).toHaveText('140', { timeout: 45_000 });
    expect(externalModelRequests).toEqual([]);
  });
}

test('only enables imported models for the phone that holds the file', async ({ browser, page, context, baseURL }) => {
  const file = process.env.DARTBRAIN_E2E_DART_SENSE_ONNX;
  test.skip(!file, 'Set DARTBRAIN_E2E_DART_SENSE_ONNX to the verified local ONNX export.');
  test.setTimeout(180_000);
  await startUsbMatch(page, context);
  const phone = await addPhone(browser, page, baseURL!, 'Android links');
  try {
    const usbMenu = await openSettings(page, USB);
    const usbChoice = usbMenu.getByLabel('Spitzendetektor dieser Kamera');
    await expect(usbChoice.locator('option[value="dart_sense"]:not(:disabled)')).toHaveCount(0);
    await closeSettings(usbMenu);

    await openScorerSettings(phone.page);
    await phone.page.getByText('Lokale Modelle hinzufügen', { exact: true }).click();
    const chooserPromise = phone.page.waitForEvent('filechooser');
    await phone.page.getByRole('button', { name: 'Dart Sense · ONNX importieren', exact: true }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles(file!);
    await expect(phone.page.getByRole('button', { name: 'Dart Sense · ONNX entfernen', exact: true })).toBeVisible({ timeout: 45_000 });
    await closeScorerSettings(phone.page);

    const phoneMenu = await openSettings(page, 'Android links', true);
    const phoneChoice = phoneMenu.getByLabel('Spitzendetektor dieser Kamera');
    await expect(phoneChoice.locator('option[value="dart_sense"]:not(:disabled)')).toHaveCount(1, { timeout: 20_000 });
    await phoneChoice.selectOption('dart_sense');
    await expect.poll(() => phone.page.evaluate(() => (window as unknown as {
      __scorer: { tipDetector: { active: string; status: string } };
    }).__scorer.tipDetector), { timeout: 65_000 }).toEqual({ active: 'dart_sense', status: 'ready' });
    await expect(phoneMenu.getByText('Aktiv: Dart Sense · ONNX', { exact: true })).toBeVisible({ timeout: 65_000 });
    await closeSettings(phoneMenu);
    const reopenedUsbMenu = await openSettings(page, USB);
    await expect(reopenedUsbMenu.getByLabel('Spitzendetektor dieser Kamera')).toHaveValue('dartbrain');
    await expect(reopenedUsbMenu.getByText(/^Aktiv: DartBrain 960/)).toBeVisible();
    await expect(page.getByTestId('visit-total')).toHaveText('0');
  } finally { await phone.context.close(); }
});

test('switches real tip detectors in the camera menu only on an empty board', async ({page,context}) => {
  test.skip(!existsSync(new URL('../../src/client/public/models/dartscribe.onnx', import.meta.url)), 'Run npm run models:dartscribe first.');
  test.setTimeout(150_000);
  const inferenceRequests: string[] = [];
  page.on('request', request => { if (request.url().endsWith('/models/dartscribe.onnx')) inferenceRequests.push(request.url()); });
  await startUsbMatch(page,context);
  const cameras = await openCameraMenu(page);
  const choice = cameras.getByLabel('Spitzendetektor dieser Kamera');
  await expect(choice).toHaveValue('dartbrain');
  expect(inferenceRequests).toHaveLength(0);
  await choice.selectOption('dartscribe');
  await expect(cameras.getByText(/^Aktiv: dartscribe/)).toBeVisible({timeout:60_000});
  expect(inferenceRequests).toHaveLength(1);
  await closeSettings(cameras);
  await showScene(page,'darts');
  await expect(page.getByTestId('visit-total')).toHaveText('140',{timeout:45_000});
  const slots = await page.locator('[data-visit-slot]').allTextContents();
  const menu = await openCameraMenu(page);
  await menu.getByLabel('Spitzendetektor dieser Kamera').selectOption('dartbrain');
  await expect(menu.getByText(/Auswahl wird nach zwei frischen Bildern/)).toBeVisible();
  await expect(page.getByTestId('visit-total')).toHaveText('140');
  expect(await page.locator('[data-visit-slot]').allTextContents()).toEqual(slots);
  await showScene(page,'empty');
  await expect(menu.getByText(/^Aktiv: DartBrain 960$/)).toBeVisible({timeout:60_000});
  await closeSettings(menu);
  await expect(page.getByTestId('visit-total')).toHaveText('140');
});

test('preserves the per-camera tip detector preference when ONNX is missing', async ({page,context}) => {
  test.setTimeout(120_000);
  await page.route('**/models/dartscribe.onnx', route => route.fulfill({status:404}));
  await startUsbMatch(page,context);
  const menu = await openCameraMenu(page);
  await menu.getByLabel('Spitzendetektor dieser Kamera').selectOption('dartscribe');
  await expect(menu.getByText(/^Aktiv: DartBrain 960 · dartscribe konnte nicht verwendet werden/)).toBeVisible({timeout:25_000});
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('dartbrain_scorer_settings') ?? '{}')
    .profilesByCamera?.['USB Board']?.tipDetector)).toBe('dartscribe');
  await closeSettings(menu);
  await page.reload();
  const reopened = await openCameraMenu(page);
  await expect(reopened.getByLabel('Spitzendetektor dieser Kamera')).toHaveValue('dartscribe',{timeout:30_000});
  await expect(reopened.getByText(/^Aktiv: DartBrain 960 · dartscribe konnte nicht verwendet werden/)).toBeVisible({timeout:30_000});
  await closeSettings(reopened);
  await showScene(page,'darts');
  await expect(page.getByTestId('visit-total')).toHaveText('140',{timeout:45_000});
});

test('selects USB and two phone views on the tablet and preserves isolated zoom and lens calibrations',async({browser,page,context,baseURL},testInfo)=>{
 test.setTimeout(240000);
 await startUsbMatch(page,context);
 const phones:Array<{context:BrowserContext;page:Page}>=[];
 try{
  phones.push(await addPhone(browser,page,baseURL!,'iPhone links'));
  phones.push(await addPhone(browser,page,baseURL!,'Android rechts'));
  await expect(page.getByTestId('connected-camera-count')).toHaveText('3');
  await page.screenshot({path:testInfo.outputPath('board-camera-controls.png')});
  await selectCamera(page,'Grafik');await boardHeaderLayout(page);
  await page.getByRole('button',{name:/^Kameras/}).first().click();
  await globalShareAboveTabs(page.getByRole('dialog',{name:'Kameras',exact:true}));
  await setSwitch(page.getByRole('switch',{name:/^Kamerabilder im Spiel teilen/}),false);
  await page.keyboard.press('Escape');
  const gameUrl=page.url();const slots=await page.locator('[data-visit-slot]').allTextContents();
  const settingsA=await openSettings(page,'iPhone links');
  await expect(settingsA.getByRole('tab',{name:'iPhone links',exact:true})).toHaveAttribute('aria-selected','true');
  await adjust(settingsA,'Kamera-Zoom','ArrowRight',1.05);await lens(settingsA,1,phones[0].page,page);
  const boardSelection=await page.locator('.board-camera-picker').getAttribute('data-selected-camera');
  await settingsA.getByRole('tab',{name:'Android rechts',exact:true}).click();
  await expect(settingsA.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toHaveAttribute('aria-valuenow','1');
  await expect(page.locator('.board-camera-picker')).toHaveAttribute('data-selected-camera',boardSelection!);
  await settingsA.getByRole('tab',{name:USB,exact:true}).click();
  const actualCamera=await page.getByTestId('ipad-camera-preview').evaluate((video:HTMLVideoElement)=>({
   trackLabel:(video.srcObject as MediaStream|null)?.getVideoTracks()[0]?.label,
   trackDeviceId:(video.srcObject as MediaStream|null)?.getVideoTracks()[0]?.getSettings().deviceId,
   storedCamera:JSON.parse(localStorage.getItem('dartbrain_scorer_settings')??'{}').camera,
  }));
  await testInfo.attach('local-camera-selection',{body:JSON.stringify(actualCamera),contentType:'application/json'});
  expect(actualCamera.trackLabel).toBe(USB);
  await expect(settingsA.getByLabel('Kamera auf diesem Gerät',{exact:true})).toHaveValue('board-usb');
  await expect(page.locator('.board-camera-picker')).toHaveAttribute('data-selected-camera',boardSelection!);
  await settingsA.getByRole('tab',{name:'iPhone links',exact:true}).click();
  await expect(settingsA.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toHaveAttribute('aria-valuenow','1.05');
  await closeSettings(settingsA);
  await page.getByRole('button',{name:'Kameras',exact:true}).click();
  await page.getByRole('button',{name:'Kamera trennen: iPhone links',exact:true}).click();
  const disconnect=page.getByRole('dialog').filter({has:page.getByRole('heading',{name:'Kamera trennen?',exact:true})});
  await expect(disconnect).toContainText('iPhone links');
  await disconnect.getByRole('button',{name:'Nein',exact:true}).click();
  await expect(disconnect).toBeHidden();
  await closeSettings(page.getByRole('dialog',{name:'Kameras',exact:true}));
  await expect(page.getByTestId('live-board-feed').or(page.getByTestId('remote-board-preview')).or(page.getByTestId('native-board-video')).first()).toBeVisible();
  const settingsB=await openSettings(page,'Android rechts');
  await expect(settingsB.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toHaveAttribute('aria-valuenow','1');
  await adjust(settingsB,'Kamera-Zoom','ArrowRight',1.05);await adjust(settingsB,'Kamera-Zoom','ArrowRight',1.1);await lens(settingsB,-2);
  await closeSettings(settingsB);
  const settingsUsb=await openSettings(page,USB);
  await expect(settingsUsb).toContainText(USB);
  await expect(settingsUsb.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toHaveAttribute('aria-valuenow','1');
  for(const value of [1.05,1.1,1.15])await adjust(settingsUsb,'Kamera-Zoom','ArrowRight',value);
  await lens(settingsUsb,3);await closeSettings(settingsUsb);
  // Reopening, switching and even a mounted phone's reload must not transplant another lens.
  for(const [name,zoom,lensValue] of [['iPhone links',1.05,1],['Android rechts',1.1,-2],[USB,1.15,3]] as const){
   const settings=await openSettings(page,name);
   await expect.poll(async()=>Number(await settings.getByRole('slider',{name:'Kamera-Zoom',exact:true}).getAttribute('aria-valuenow'))).toBeCloseTo(zoom,4);
   await readLens(settings,lensValue);await closeSettings(settings);
  }
  await phones[0].page.reload();await startScorerCamera(phones[0].page);
  const restored=await openSettings(page,'iPhone links');
  await expect.poll(async()=>Number(await restored.getByRole('slider',{name:'Kamera-Zoom',exact:true}).getAttribute('aria-valuenow'))).toBeCloseTo(1.05,4);
  await readLens(restored,1);
  await page.screenshot({path:testInfo.outputPath('iphone-camera-settings.png'),fullPage:true});
  await closeSettings(restored);
  await selectCamera(page,'Grafik');
  await expect(page.getByTestId('live-board-feed')).toHaveCount(0);
  await expect(page.locator('[data-grid-item="board"] video')).toHaveCount(0);
  await page.getByRole('button',{name:/^Kameras/}).first().click();
  await expect(page.getByRole('switch',{name:/^Kamerabilder im Spiel teilen/})).not.toBeChecked();
  await page.keyboard.press('Escape');
  expect(page.url()).toBe(gameUrl);
  expect(await page.locator('[data-visit-slot]').allTextContents()).toEqual(slots);
 }finally{for(const phone of phones)await phone.context.close();}
});

test('keeps an offline selected camera identified and never applies its controls to another camera',async({browser,page,context,baseURL})=>{
 test.setTimeout(120000);
 await startUsbMatch(page,context);
 const phone=await addPhone(browser,page,baseURL!,'Montiertes iPhone');
 try{
  const settings=await openSettings(page,'Montiertes iPhone');
  await expect(settings.getByLabel('Optischer Zoom',{exact:true})).toHaveCount(0);
  await adjust(settings,'Kamera-Zoom','ArrowRight',1.05);
  await phone.context.close();
  await expect(page.getByRole('alert').filter({hasText:'Dieses Gerät ist nicht verbunden.'})).toBeVisible();
  for(const slider of await settings.getByRole('slider').all())await expect(slider).toBeDisabled();
  await expect(settings.getByRole('button',{name:/^Kamera (starten|beenden)$/})).toBeDisabled();
  await expect(settings.getByRole('tab',{name:'Montiertes iPhone',exact:true})).toHaveAttribute('aria-selected','true');
  await expect(page.getByTestId('selected-camera-name')).toContainText('Montiertes iPhone');
  await closeSettings(settings);
  const usb=await openSettings(page,USB);
  await expect(usb.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toHaveAttribute('aria-valuenow','1');
  await expect(usb.getByText('Gespeicherte Linsenkorrektur: 0',{exact:true})).toBeVisible();
  await closeSettings(usb);
 }finally{await phone.context.close();}
});


test('recovers a paused inference video, verifies the empty board and refreshes the calibration still',async({page,context},info)=>{
 test.setTimeout(120000);
 await startUsbMatch(page,context);
 await selectCamera(page,USB);
 const source=page.getByTestId('ipad-camera-preview');
 await showScene(page,'darts');
 await expect(page.getByRole('button',{name:/Wurf 3 korrigieren:/})).toBeVisible({timeout:30000});
 await page.getByRole('button',{name:'Weiter',exact:true}).click();
 await expect(page.locator('[data-waiting="true"]')).toBeVisible();
 await expect(page.locator('[data-status-icon="board-not-empty"] svg')).toBeVisible();
 await expect(page.locator('[data-waiting="true"]')).toContainText('Scheibe nicht leer');
 await source.evaluate((v:HTMLVideoElement)=>v.pause());
 await showScene(page,'empty');
 await expect.poll(()=>source.evaluate((v:HTMLVideoElement)=>v.paused)).toBe(false);
 await expect(page.locator('[data-waiting="true"]')).toHaveCount(0,{timeout:15000});
 const slots=await page.locator('[data-visit-slot]').allTextContents();
 const dialog=await openSettings(page,USB);
 await dialog.getByRole('button',{name:'Kalibrieren',exact:true}).click();
 await expect(dialog.getByText(/Eingefrorene Aufnahme/)).toBeVisible();
 const pixels=()=>dialog.getByTestId('camera-settings-preview').locator('canvas').evaluate((c:HTMLCanvasElement)=>c.toDataURL());
 const empty=await pixels();
 await showScene(page,'darts');
 await dialog.getByRole('button',{name:'Bild aktualisieren',exact:true}).click();
 await expect.poll(pixels).not.toBe(empty);
 const darts=await pixels();
 await source.evaluate((v:HTMLVideoElement)=>v.pause());
 await showScene(page,'empty');
 await dialog.getByRole('button',{name:'Bild aktualisieren',exact:true}).click();
 await expect.poll(pixels).not.toBe(darts);
 expect(await page.locator('[data-visit-slot]').allTextContents()).toEqual(slots);
 await dialog.screenshot({path:info.outputPath('fresh-calibration-still.png')});
 await dialog.getByRole('button',{name:'Abbrechen',exact:true}).click();
 await closeSettings(dialog);
});


test('private iPhone settings work without VideoEncoder and both cameras must freshly confirm an empty board',async({browser,page,context,baseURL},info)=>{
 test.setTimeout(180000);
 await context.addInitScript(()=>Object.defineProperty(globalThis,'RTCPeerConnection',{value:undefined,configurable:true}));
 await startUsbMatch(page,context);
 const phone=await addPhone(browser,page,baseURL!,'iPhone ohne Encoder',true);
 try{
  const dialog=await openSettings(page,'iPhone ohne Encoder',true);
  const photo=dialog.getByTestId('camera-settings-fallback');
  await expect(photo).toBeVisible({timeout:15000});
  await expect.poll(()=>photo.evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBeGreaterThanOrEqual(960);
  expect(await phone.page.evaluate(()=>typeof VideoEncoder)).toBe('undefined');
  await dialog.getByRole('button',{name:'Kamera beenden',exact:true}).click();
  await expect(dialog.getByRole('button',{name:'Kamera starten',exact:true})).toBeEnabled({timeout:15000});
  await expect(photo).toHaveCount(0);
  await dialog.getByRole('button',{name:'Kamera starten',exact:true}).click();
  await expect(dialog.getByRole('button',{name:'Kamera beenden',exact:true})).toBeEnabled({timeout:20000});
  await expect(photo).toBeVisible({timeout:15000});
  await adjust(dialog,'Kamera-Zoom','ArrowRight',1.05);
  await lens(dialog,1,phone.page,page);
  await expect(photo).toBeVisible({timeout:15000});
  await expect.poll(()=>photo.evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBeGreaterThanOrEqual(960);
  await dialog.screenshot({path:info.outputPath('iphone-compatible-private-preview.png')});
  expect(await phone.page.evaluate(()=>(window as unknown as {__cameraBytes:number}).__cameraBytes)).toBeLessThan(16*1024);
  await closeSettings(dialog);
  const livePhoto=page.getByTestId('remote-board-preview');
  await expect(livePhoto).toBeVisible({timeout:15000});
  await expect(page.locator('.match-board__recognition')).not.toContainText('Keine automatische Erkennung');
  await expect.poll(()=>livePhoto.evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBeGreaterThanOrEqual(960);
  const stranger=await browser.newContext({baseURL});
  try { const response=await stranger.request.get((await livePhoto.getAttribute('data-source'))!);expect(response.status()).toBe(403); }
  finally {await stranger.close();}
  await page.screenshot({path:info.outputPath('iphone-board-live-fallback.png')});
  // The phone's ordinary quiet-board checks stay off. Awaiting-clear must reach it via scorer_state.
  await phone.page.evaluate(()=>{const r=(window as unknown as {__scorer:{setPeriodicBoardChecks:(enabled:boolean)=>void;motion:{arm:()=>void}}}).__scorer;r.setPeriodicBoardChecks(false);r.motion.arm();});
  await selectCamera(page,'Grafik');
  // Enter a manual visit on an empty physical board, then require both cameras to re-check.
  const board=page.getByTestId('dartboard');await expect(board).toHaveAttribute('data-can-throw','true');
  const box=await board.boundingBox();if(!box)throw new Error('board missing');
  await board.click({position:{x:box.width*.5,y:box.height*.35}});
  await page.getByRole('button',{name:'Weiter',exact:true}).click();
  await expect.poll(()=>phone.page.evaluate(()=>(window as unknown as {__clearStates:Array<{waiting:boolean;cameras:number}>}).__clearStates.some(s=>s.waiting&&s.cameras===2)),{timeout:10000}).toBe(true);
  await expect.poll(()=>phone.page.evaluate(()=>{const states=(window as unknown as {__clearStates:Array<{waiting:boolean;cameras:number}>}).__clearStates;const start=states.findIndex(s=>s.waiting);return start>=0&&states.slice(start+1).some(s=>!s.waiting&&s.cameras===2);}),{timeout:20000}).toBe(true);
  // A new physical dart must become scoreable again; neither camera is discarded from the quorum.
  await showScene(phone.page,'darts');
  await expect(page.locator('[data-visit-slot]').first()).not.toContainText('—',{timeout:30000});
 }finally{await phone.context.close();}
});

test('saves one diagnostic image per camera directly in the match without continuous recording', async ({ browser, page, context, baseURL }) => {
  test.setTimeout(110_000);
  await startUsbMatch(page, context);
  const phone = await addPhone(browser, page, baseURL!, 'iPhone Diagnose', true);
  try {
    // The test phone's motion loop is disarmed. The capture must find tips without scoring them.
    await showScene(phone.page, 'darts');
    await page.getByRole('button', { name: 'Wurfdiagnose sichern', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Wurfdiagnose sichern', exact: true });
    await dialog.getByRole('button', { name: 'Doppelerkennung sichern', exact: true }).click();
    await expect(dialog.getByText('2 / 2 Kamerabilder gespeichert', { exact: true })).toBeVisible({ timeout: 55_000 });
    await expect(dialog.getByText('USB Board · Gespeichert', { exact: true })).toBeVisible();
    await expect(dialog.getByText('iPhone Diagnose · Gespeichert', { exact: true })).toBeVisible();
    await expect(page.getByTestId('visit-total')).toHaveText('0');

    const headers = { Authorization: 'Bearer ' + operatorKey };
    const state = await (await page.request.get('/api/dartbrain/training/status', { headers })).json();
    expect(state).toMatchObject({ activeSessionId: null, recording: false, sessions: [{ name: 'Wurfdiagnose', state: 'paused', images: 2, beforeImages: 0 }] });
    const result = await (await page.request.get('/api/dartbrain/training/sessions/' + state.sessions[0].id + '/images', { headers })).json();
    expect(result.images).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'duplicate', cameraName: 'USB Board' }),
      expect.objectContaining({ kind: 'duplicate', cameraName: 'iPhone Diagnose', predictions: expect.arrayContaining([expect.objectContaining({ label: 'T20' })]) }),
    ]));
  } finally { await phone.context.close(); }
});

test('owner can explicitly confirm a blocked empty board without changing points',async({page,context},info)=>{
 await startUsbMatch(page,context);await showScene(page,'darts');
 await expect(page.locator('[data-visit-slot]').nth(2)).not.toContainText('—',{timeout:30000});
 await page.getByRole('button',{name:'Weiter',exact:true}).click();
 const confirm=page.getByRole('button',{name:'Board ist leer',exact:true});await expect(confirm).toBeVisible();
 const clearance=page.getByRole('button',{name:/Leerprüfung je Kamera: USB Board.*Dart gemeldet.*Bild aktuell/});
 await expect(clearance).toBeVisible();
 await clearance.click();
 await expect(page.getByText('Leerprüfung je Kamera',{exact:true})).toBeVisible();
 await page.screenshot({path:info.outputPath('board-clearance-camera-status.png'),animations:'disabled'});
 await clearance.click();
 const scores=await page.locator('[data-player="Ben"]').innerText();
 await confirm.click();const dialog=page.getByRole('dialog',{name:'Leere Scheibe bestätigen',exact:true});
 await dialog.screenshot({path:info.outputPath('manual-empty-confirmation.png')});
 await dialog.getByRole('button',{name:'Board ist leer bestätigen',exact:true}).click();
 await expect(confirm).toHaveCount(0);expect(await page.locator('[data-player="Ben"]').innerText()).toBe(scores);
 await page.waitForTimeout(1200);await expect(page.locator('[data-visit-slot]').first()).toContainText('—');
});


test('private tabs work with both sharing switches off and persist settings per physical camera',async({browser,page,context,baseURL},info)=>{
 test.setTimeout(240000);
 await startUsbMatch(page,context);
 const phone=await addPhone(browser,page,baseURL!,'Privates iPhone');
 try{
  const menu=await openSettings(page,'Privates iPhone');
  await globalShareAboveTabs(menu);
  await setSwitch(menu.getByRole('switch',{name:/^Kamerabilder im Spiel teilen/}),false);
  await openScorerSettings(phone.page);
  await phone.page.getByLabel('Share this view',{exact:true}).selectOption('disabled');
  await closeScorerSettings(phone.page);
  await expect(menu.getByTestId('camera-settings-native-video')).toBeVisible({timeout:20000});
  await adjust(menu,'Kamera-Zoom','ArrowRight',1.05);await lens(menu,1);
  await expect(menu.getByRole('switch',{name:/^Kamerabilder im Spiel teilen/})).not.toBeChecked();
  await menu.getByRole('tab',{name:USB,exact:true}).click();
  await expect(page.getByTestId('selected-camera-name')).toContainText('Privates iPhone');
  const camera=menu.getByLabel('Kamera auf diesem Gerät',{exact:true});
  const model=menu.getByLabel('Erkennungsmodell dieser Kamera',{exact:true});
  await expect(camera).toHaveValue('board-usb');
  await adjust(menu,'Kamera-Zoom','ArrowRight',1.05);await lens(menu,2);
  await model.selectOption('s_1280');await expect(model).toBeEnabled({timeout:30000});
  await expect(model).toHaveValue('s_1280');
  await camera.selectOption('tablet-camera');await expect(camera).toBeEnabled({timeout:30000});
  await expect(model).toHaveValue('s_960');
  await expect(menu.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toHaveAttribute('aria-valuenow','1');
  await expect(menu.getByText('Gespeicherte Linsenkorrektur: 0',{exact:true})).toBeVisible();
  await adjust(menu,'Kamera-Zoom','ArrowRight',1.05);await adjust(menu,'Kamera-Zoom','ArrowRight',1.1);await lens(menu,-1);
  await camera.selectOption('board-usb');await expect(camera).toBeEnabled({timeout:30000});
  await expect(model).toHaveValue('s_1280');
  await expect(menu.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toHaveAttribute('aria-valuenow','1.05');
  await expect(menu.getByText('Gespeicherte Linsenkorrektur: 2',{exact:true})).toBeVisible();
  await camera.selectOption('tablet-camera');await expect(camera).toBeEnabled({timeout:30000});
  await expect(model).toHaveValue('s_960');
  await expect(menu.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toHaveAttribute('aria-valuenow','1.1');
  await expect(menu.getByText('Gespeicherte Linsenkorrektur: -1',{exact:true})).toBeVisible();
  await menu.screenshot({path:info.outputPath('device-tabs-private-per-camera.png')});
  await closeSettings(menu);
  await expect(page.getByTestId('selected-camera-name')).toContainText('Privates iPhone');
  await expect(page.getByTestId('native-board-video')).toBeVisible({timeout:20000});
  expect(await phone.page.getByTestId('scorer-status').innerText()).toBe('Scoring for a player');
 }finally{await phone.context.close();}
});


test('camera transmission rates use the same source sample on phone and tablet, tolerate clock skew and expire stopped traffic',async({browser,page,context,baseURL},info)=>{
 test.setTimeout(150000);
 await context.addInitScript(()=>Object.defineProperty(globalThis,'RTCPeerConnection',{value:undefined,configurable:true}));
 await startUsbMatch(page,context);
 const phone=await addPhone(browser,page,baseURL!,'iPhone Messwerte',true);
 await phone.page.setViewportSize({width:390,height:844});
 try{
  // Record rendered source samples, so a private owner sample can be compared despite polling lag.
  // Deliberately skew this phone's clock: owner freshness must follow local receipt, not phone time.
  await phone.page.evaluate(()=>{
   const clock=Date.now.bind(Date);Date.now=()=>clock()+3_600_000;
   const samples=new Map<string,string>();
   (window as unknown as {__transmissionSamples:Map<string,string>}).__transmissionSamples=samples;
   const record=()=>{const el=document.querySelector('[data-testid="camera-transmission"]');if(el?.getAttribute('data-sampled-at'))samples.set(el.getAttribute('data-sampled-at')!,el.textContent??'');};
   new MutationObserver(record).observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});record();
  });
  const dialog=await openSettings(page,'iPhone Messwerte',true);
  const owner=dialog.getByTestId('camera-transmission');
  await expect(owner).toHaveAttribute('data-mode','live',{timeout:15000});
  await expect(owner).toContainText('960 × 960');
  await expect(owner).toContainText('FPS');await expect(owner).toContainText('MB/s');
  const sample=await owner.evaluate(el=>({at:el.getAttribute('data-sampled-at')!,text:el.textContent??''}));
  await expect.poll(()=>phone.page.evaluate(at=>(window as unknown as {__transmissionSamples:Map<string,string>}).__transmissionSamples.get(at),sample.at)).toBe(sample.text);
  // This device has no VideoEncoder; FPS come from successful JPEG preview uploads, never 25/30 defaults.
  expect(await phone.page.evaluate(()=>typeof VideoEncoder)).toBe('undefined');
  expect(sample.text).not.toMatch(/· (25|30) FPS/);
  await dialog.screenshot({path:info.outputPath('camera-source-rates-tablet.png')});
  await phone.page.getByTestId('camera-transmission').screenshot({path:info.outputPath('camera-source-rates-phone.png')});
  await info.attach('matching-camera-sample',{body:JSON.stringify(sample),contentType:'application/json'});
  await closeSettings(dialog);await selectCamera(page,'Grafik');
  await expect(phone.page.getByTestId('camera-transmission')).toHaveText('Verbunden · kein Livestream',{timeout:10000});
  // Opening the menu starts a new private live preview even with public media sharing disabled.
  await page.getByRole('button',{name:'Kameras',exact:true}).click();
  const reopened=page.getByRole('dialog',{name:'Kameras',exact:true});
  await reopened.getByRole('tab',{name:'iPhone Messwerte',exact:true}).click();
  await expect(reopened.getByTestId('camera-transmission')).toHaveAttribute('data-mode','live',{timeout:15000});
  await page.setViewportSize({width:390,height:844});
  await reopened.getByTestId('camera-transmission').scrollIntoViewIfNeeded();
  await expect(reopened.getByTestId('camera-transmission')).toBeInViewport();
  await reopened.getByRole('button',{name:'Kalibrieren',exact:true}).click();
  const preview=reopened.getByTestId('camera-settings-preview');
  await preview.scrollIntoViewIfNeeded();
  await previewVisible(reopened);
  const bounds=await preview.boundingBox();expect(bounds!.width).toBeGreaterThanOrEqual(160);expect(bounds!.width).toBeLessThan(390);
  await preview.press('Enter');await expect(preview).toHaveAttribute('data-magnified','true');
  await preview.press('Enter');await expect(preview).toHaveAttribute('data-magnified','false');
  await reopened.getByRole('button',{name:'Abbrechen',exact:true}).click();
 }finally{await phone.context.close();}
});

test('board pills measure the selected displayed preview, reset on switches and distinguish local from received JPEGs',async({browser,page,context,baseURL},info)=>{
 test.setTimeout(120000);
 await context.addInitScript(()=>Object.defineProperty(globalThis,'RTCPeerConnection',{value:undefined,configurable:true}));
 await startUsbMatch(page,context);
 await selectCamera(page,USB);
 const fps=page.getByTestId('board-camera-fps'),rate=page.getByTestId('board-camera-rate');
 await expect(rate).toHaveText('Lokal · 0 MB/s',{timeout:15000});
 const number=async(locator:Locator)=>Number((await locator.innerText()).replace(',','.').replace(/[^\d.]/g,''));
 await expect.poll(()=>number(fps)).toBeGreaterThan(5);
 const local=await fps.innerText();
 await selectCamera(page,'Grafik');
 await expect(page.getByTestId('board-camera-metrics')).toHaveCount(0);
 await expect(page.getByTestId('board-model-status').locator(':scope > div')).toHaveCount(3);
 await page.screenshot({path:info.outputPath('board-graphics-model-status-tablet.png')});
 const phone=await addPhone(browser,page,baseURL!,'iPhone Empfang',true);
 try{
  await phone.page.evaluate(()=>{const original=Date.now.bind(Date);Date.now=()=>original()+3_600_000;});
  await selectCamera(page,'iPhone Empfang');
  await expect(fps).toHaveText('–');await expect(rate).toHaveText('–');
  await expect(page.getByTestId('remote-board-preview')).toBeVisible({timeout:15000});
  await expect.poll(()=>number(fps),{timeout:15000}).toBeGreaterThan(0);
  await expect.poll(()=>number(rate),{timeout:15000}).toBeGreaterThan(0);
  // Source JPEG polling is 1.5s, not the camera's nominal sensor rate or the display's RAF rate.
  await page.waitForTimeout(3500);
  expect(await number(fps)).toBeLessThan(1.5);
  await expect(fps).toHaveText(/^\d+,\d FPS$/);
  await expect(rate).not.toContainText('Lokal');
  const received=await fps.innerText();
  await page.setViewportSize({width:390,height:844});
  await page.getByTestId('board-camera-metrics').scrollIntoViewIfNeeded();
  const boxes = await page.locator('.match-board').evaluate(element => {
   const rect = (selector: string) => element.querySelector<HTMLElement>(selector)!.getBoundingClientRect().toJSON();
   return {
    preview: rect('.match-board__preview'), pills: rect('.board-camera-metrics'),
    status: rect('.match-board__model-status'),
   };
  });
  expect(boxes.pills.left).toBeGreaterThanOrEqual(boxes.preview.left + boxes.preview.width / 2);
  expect(boxes.pills.right).toBeLessThanOrEqual(boxes.preview.right);
  expect(boxes.pills.top - boxes.preview.top).toBeLessThan(8);
  expect(boxes.status.top).toBeGreaterThanOrEqual(boxes.preview.bottom);
  await expect(page.getByTestId('board-model-status').locator(':scope > div')).toHaveCount(3);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({path:info.outputPath('board-received-jpeg-pills-phone.png')});
  await page.setViewportSize({width:1024,height:768});
  await selectCamera(page,USB);
  await expect(fps).toHaveText('–');await expect(rate).toHaveText('–');
  await expect(rate).toHaveText('Lokal · 0 MB/s',{timeout:10000});
  await expect.poll(()=>number(fps)).toBeGreaterThan(5);
  expect(await number(fps)).toBeGreaterThan(Number(received.replace(',','.').replace(/[^\d.]/g,'')));
  await page.screenshot({path:info.outputPath('board-local-preview-pills-tablet.png')});
  await info.attach('displayed-fps-modes',{body:JSON.stringify({local,jpeg:received}),contentType:'application/json'});
 }finally{await phone.context.close();}
});

/** Inspect actual native video-track peers, excluding the existing data-channel mesh. */
async function recordNativePeers(context:BrowserContext){
 await context.addInitScript(()=>{
  const peers:RTCPeerConnection[]=[];
  (window as unknown as {__nativePeers:RTCPeerConnection[]}).__nativePeers=peers;
  const Base=RTCPeerConnection;
  window.RTCPeerConnection=class extends Base{
   constructor(configuration?:RTCConfiguration){super(configuration);peers.push(this);}
  };
 });
}
async function nativeReceiverCount(page:Page){
 return page.evaluate(()=>(window as unknown as {__nativePeers:RTCPeerConnection[]}).__nativePeers.filter(peer=>
  peer.connectionState!=='closed'&&peer.getReceivers().some(receiver=>receiver.track?.kind==='video')).length);
}

test.describe('iPad display and iPhone camera',()=>{
 test.use({userAgent:'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'});
for(const presentationApi of ['RVFC','playback quality'] as const) test(`native private WebRTC reuses one stream, freezes calibration, falls back on interruption and leaves scoring active (${presentationApi})`,async({browser,page,context,baseURL},info)=>{
 test.setTimeout(240000);
 await recordNativePeers(context);
 if(presentationApi==='playback quality')await context.addInitScript(()=>Object.defineProperty(HTMLVideoElement.prototype,'requestVideoFrameCallback',{value:undefined,configurable:true}));
 await startUsbMatch(page,context);
 const phone=await addPhone(browser,page,baseURL!,'iPhone WebRTC',true);
 let jpegUploads=0;
 phone.page.on('request',request=>{if(request.method()==='POST'&&request.url().includes('/camera-preview/'))jpegUploads++;});
 try{
  const menu=await openSettings(page,'iPhone WebRTC');
  await setSwitch(menu.getByRole('switch',{name:/^Kamerabilder im Spiel teilen/}),false);
  await openScorerSettings(phone.page);
  await phone.page.getByLabel('Share this view',{exact:true}).selectOption('disabled');
  await closeScorerSettings(phone.page);
  expect(await phone.page.evaluate(()=>typeof VideoEncoder)).toBe('undefined');
  const live=menu.getByTestId('camera-settings-native-video');
  try { await expect(menu.getByTestId('camera-preview-mode')).toHaveText('Livevideo · iPhone WebRTC',{timeout:30000}); }
  catch(error) {
   const videos=await page.locator('video').evaluateAll(elements=>(elements as HTMLVideoElement[]).map(element=>({testId:element.dataset.testid,ready:element.readyState,paused:element.paused,time:element.currentTime,quality:element.getVideoPlaybackQuality?{total:element.getVideoPlaybackQuality().totalVideoFrames,dropped:element.getVideoPlaybackQuality().droppedVideoFrames}:null,webkitDecoded:(element as unknown as {webkitDecodedFrameCount?:number}).webkitDecodedFrameCount,opacity:getComputedStyle(element).opacity,bounds:element.getBoundingClientRect().toJSON()})));
   await info.attach('actual-native-video-diagnostics',{body:JSON.stringify(videos),contentType:'application/json'});throw error;
  }
  await expect(live).toHaveCSS('opacity','1');
  await expect(menu.getByRole('button',{name:'Kamera beenden',exact:true})).toBeEnabled();
  await expect(menu.getByText('Die ausgewählte Kamera ist ausgeschaltet.',{exact:true})).toHaveCount(0);
  await expect.poll(()=>nativeReceiverCount(page)).toBe(1);
  const ids=await page.evaluate(()=>[...document.querySelectorAll<HTMLVideoElement>('[data-testid="camera-settings-native-video"], [data-testid="native-board-video"]')].map(video=>(video.srcObject as MediaStream|null)?.id));
  expect(ids).toHaveLength(2);expect(new Set(ids).size).toBe(1);
  const originalStream=ids[0];
  await expect(menu.getByTestId('camera-transmission')).toHaveAttribute('data-mode','live',{timeout:10000});
  await menu.screenshot({path:info.outputPath('private-webrtc-camera-menu.png')});
  await page.waitForTimeout(2000);const steady=jpegUploads;
  await page.waitForTimeout(3200);expect(jpegUploads).toBe(steady);
  await adjust(menu,'Kamera-Zoom','ArrowRight',1.05);
  await expect.poll(()=>phone.page.evaluate(()=>(window as unknown as {__scorer:{digitalZoom:number}}).__scorer.digitalZoom)).toBe(1.05);
  await expect.poll(()=>live.evaluate((video:HTMLVideoElement)=>(video.srcObject as MediaStream|null)?.id)).toBe(originalStream);
  await menu.getByRole('button',{name:'Kalibrieren',exact:true}).click();
  const frozen=menu.getByTestId('camera-settings-fallback');
  await expect(menu.getByTestId('camera-preview-mode')).toHaveText('Kalibrierungsbild · iPhone WebRTC');
  await expect(frozen).toBeVisible({timeout:20000});
  await expect.poll(()=>frozen.evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBeGreaterThanOrEqual(960);
  const firstFrame=await frozen.getAttribute('src');
  const before=await page.locator('[data-visit-slot]').allTextContents();
  await showScene(phone.page,'darts');await page.waitForTimeout(2000);
  expect(await frozen.getAttribute('src')).toBe(firstFrame);
  expect(await page.locator('[data-visit-slot]').allTextContents()).toEqual(before);
  await menu.getByRole('button',{name:'Bild aktualisieren',exact:true}).click();
  await expect.poll(()=>frozen.getAttribute('src')).not.toBe(firstFrame);
  await showScene(phone.page,'empty');
  await menu.getByRole('button',{name:'Bild aktualisieren',exact:true}).click();
  const save=menu.getByRole('button',{name:'Speichern',exact:true});
  await expect(save).toBeEnabled({timeout:20000});await save.click();
  await expect(menu.getByTestId('camera-preview-mode')).toHaveText('Livevideo · iPhone WebRTC',{timeout:15000});
  await closeSettings(menu);
  const boardVideo=page.getByTestId('native-board-video');
  await expect(page.getByTestId('board-preview-mode')).toHaveText('Livevideo');
  await expect.poll(async()=>Number((await page.getByTestId('board-camera-fps').innerText()).replace(',','.').replace(/[^\d.]/g,''))).toBeGreaterThan(1);
  await expect(page.getByTestId('board-camera-rate')).toHaveText(/^\d+,\d{2} MB\/s$/);
  await expect.poll(()=>boardVideo.evaluate((video:HTMLVideoElement)=>(video.srcObject as MediaStream|null)?.id)).toBe(originalStream);
  await expect.poll(()=>nativeReceiverCount(page)).toBe(1);
  // Decoder/connection health is insufficient: a paused actual display must restore JPEG fallback.
  await boardVideo.evaluate((video:HTMLVideoElement)=>video.pause());
  await expect(page.getByTestId('board-preview-mode')).toHaveText('Einzelbild-Vorschau',{timeout:7000});
  await expect(page.getByTestId('remote-board-preview')).toBeVisible({timeout:10000});
  await boardVideo.evaluate((video:HTMLVideoElement)=>video.play());
  await expect(page.getByTestId('board-preview-mode')).toHaveText('Livevideo',{timeout:10000});
  await page.evaluate(()=>{
   for(const peer of (window as unknown as {__nativePeers:RTCPeerConnection[]}).__nativePeers)
    if(peer.connectionState!=='closed'&&peer.getReceivers().some(receiver=>receiver.track?.kind==='video'))peer.close();
  });
  await expect(page.getByTestId('board-preview-mode')).toHaveText('Einzelbild-Vorschau',{timeout:7000});
  await expect(page.getByTestId('remote-board-preview')).toBeVisible({timeout:10000});
  const interrupted=jpegUploads;
  await expect.poll(()=>jpegUploads,{timeout:10000}).toBeGreaterThan(interrupted);
  await expect(page.getByTestId('board-preview-mode')).toHaveText('Livevideo',{timeout:25000});
  await expect.poll(()=>nativeReceiverCount(page)).toBe(1);
  await page.waitForTimeout(1800);const restored=jpegUploads;
  await page.waitForTimeout(3200);expect(jpegUploads).toBe(restored);
  await page.screenshot({path:info.outputPath('private-webrtc-board-restored.png')});
  await selectCamera(page,'Grafik');
  await expect.poll(()=>nativeReceiverCount(page)).toBe(0);
  await expect(page.getByTestId('board-camera-metrics')).toHaveCount(0);
  await expect(phone.page.getByTestId('camera-transmission')).toHaveText('Verbunden · kein Livestream',{timeout:12000});
  await phone.page.evaluate(()=>{(window as unknown as {__scorer:{motion:{arm:()=>void}}}).__scorer.motion.arm();});
  await showScene(phone.page,'darts');
  await expect(page.locator('[data-visit-slot]').first()).not.toContainText('—',{timeout:30000});
  await expect(phone.page.getByTestId('scorer-status')).toHaveText('Scoring for a player');
  await info.attach('private-preview-lifecycle',{body:JSON.stringify({sameBoardMenuStream:originalStream,steadyJpegUploads:steady,interruptedJpegUploads:interrupted,restoredJpegUploads:restored}),contentType:'application/json'});
 }catch(error){
  const videos=await page.locator('video').evaluateAll(elements=>(elements as HTMLVideoElement[]).map(element=>({testId:element.dataset.testid,ready:element.readyState,paused:element.paused,time:element.currentTime,quality:element.getVideoPlaybackQuality?{total:element.getVideoPlaybackQuality().totalVideoFrames,dropped:element.getVideoPlaybackQuality().droppedVideoFrames}:null,webkitDecoded:(element as unknown as {webkitDecodedFrameCount?:number}).webkitDecodedFrameCount,opacity:getComputedStyle(element).opacity,bounds:element.getBoundingClientRect().toJSON()})));
  await info.attach('native-video-state-at-failure',{body:JSON.stringify(videos),contentType:'application/json'});throw error;
 }finally{await phone.context.close();}
});
});
