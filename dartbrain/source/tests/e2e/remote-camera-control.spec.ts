import {expect,type Browser,type BrowserContext,type Locator,type Page} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import {test} from './dartbrain-fixtures';
import {installFakeCamera,showScene} from './fakeCamera';
import {pairingCode,renameScorerDevice,setSwitch,skipOnboarding,startScorerCamera} from './appHelpers';

// Private fixture server and test photographs only. No household cameras or games are controlled.
test.use({mediaEnabled:true,viewport:{width:1024,height:768},hasTouch:true});
const SCENES={empty:fileURLToPath(new URL('../media/board-empty.jpg',import.meta.url)),darts:fileURLToPath(new URL('../media/board-three-darts.jpg',import.meta.url))};
const USB='USB Board';
const USB_LABEL='iPad-Kamera · '+USB;

async function selectCamera(page:Page,name:string){
 await page.getByRole('button',{name:'Ansicht wählen',exact:true}).click();
 await page.getByRole('menuitem',{name,exact:true}).click();
 if(name==='Grafik'){await expect(page.getByTestId('selected-camera-name')).toHaveCount(0);return;}
 await expect(page.getByTestId('selected-camera-name')).toHaveText(name);
}
async function openSettings(page:Page,name:string,allowFallback=false){
 await selectCamera(page,name);
 if(name===USB_LABEL){
  const preview=page.locator('[data-grid-item="board"] video');await expect(preview).toBeVisible();
  await expect.poll(()=>preview.evaluate((video:HTMLVideoElement)=>(video.srcObject as MediaStream|null)?.getVideoTracks().find(track=>track.readyState==='live')?.label)).toBe(USB);
 }else if(!allowFallback){
  const live=page.getByTestId('live-board-feed');await expect(live).toBeVisible({timeout:20000});
  await expect(live).toHaveAttribute('aria-label','Live board video: '+name);
  await expect.poll(()=>live.locator('canvas').evaluate((canvas:HTMLCanvasElement)=>canvas.width>1&&canvas.height>1&&canvas.getContext('2d')!.getImageData(0,0,1,1).data[3]>0)).toBe(true);
 }
 await page.getByRole('button',{name:'Kameras',exact:true}).click();
 await page.getByRole('button',{name:'Kameraeinstellungen: '+name,exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Kameraeinstellungen · '+name,exact:true});
 await expect(dialog).toBeVisible();
 await expect(dialog.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toBeEnabled({timeout:15000});
 return dialog;
}
async function closeSettings(dialog:Locator){
 await dialog.getByRole('button',{name:'Kameraeinstellungen schließen',exact:true}).click();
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
async function lens(dialog:Locator,value:number,source?:Page,player?:Page){
 await dialog.getByRole('button',{name:'Kalibrierung starten',exact:true}).click();
 const slider=dialog.getByRole('slider',{name:'Linsenkorrektur',exact:true});
 await expect(slider).toBeEnabled({timeout:20000});
 if(source&&player){
  const before=await player.locator('[data-visit-slot]').allTextContents();
  await showScene(source,'darts');
  await dialog.getByRole('button',{name:'Kalibrierungsbild erneuern',exact:true}).click();
  await expect(slider).toBeEnabled({timeout:20000});
  expect(await player.locator('[data-visit-slot]').allTextContents()).toEqual(before);
  await showScene(source,'empty');
 }
 const direction=value<0?'ArrowLeft':'ArrowRight';
 for(let n=1;n<=Math.abs(value);n++)await adjust(dialog,'Linsenkorrektur',direction,Math.sign(value)*n);
 await dialog.getByRole('button',{name:'Kalibrierung übernehmen',exact:true}).click();
 await expect(dialog.getByRole('button',{name:'Kalibrierung starten',exact:true})).toBeVisible();
}
async function readLens(dialog:Locator,value:number){
 await dialog.getByRole('button',{name:'Kalibrierung starten',exact:true}).click();
 const slider=dialog.getByRole('slider',{name:'Linsenkorrektur',exact:true});
 await expect(slider).toBeEnabled({timeout:20000});
 await expect.poll(async()=>Number(await slider.getAttribute('aria-valuenow'))).toBe(value);
 await adjust(dialog,'Linsenkorrektur','ArrowRight',value+1);
 await dialog.getByRole('button',{name:'Kalibrierung abbrechen',exact:true}).click();
 await expect(dialog.getByText('Gespeicherte Linsenkorrektur: '+value,{exact:true})).toBeVisible();
}
async function addPhone(browser:Browser,page:Page,baseURL:string,name:string,withoutEncoder=false){
 const context=await browser.newContext({baseURL,permissions:['camera']});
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
 await page.getByRole('button',{name:'Pair scoring device',exact:true}).click();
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
 await page.getByRole('button',{name:'Einstellungen',exact:true}).click();
 await page.getByRole('tab',{name:'Kamera',exact:true}).click();
 await page.getByRole('button',{name:'USB-Kamera auf diesem iPad verwenden',exact:true}).click();
 await page.getByLabel('Kamera auswählen',{exact:true}).selectOption({label:USB});
 await expect.poll(()=>page.getByTestId('ipad-camera-preview').evaluate((video:HTMLVideoElement)=>
  (video.srcObject as MediaStream|null)?.getVideoTracks().find(track=>track.readyState==='live')?.label),{timeout:30000}).toBe(USB);
 await page.getByRole('button',{name:'Spielen',exact:true}).click();
 await page.getByRole('group',{name:'Spieler auswählen'}).getByRole('button',{name:'Ben',exact:true}).click();
 await page.getByLabel('Starting Score').selectOption('301');
 await page.getByRole('button',{name:'Start Match',exact:true}).click();
 await page.waitForURL('**/match/**');
 await expect(page.locator('.top-bar').getByRole('button',{name:'Kameras',exact:true})).toHaveCount(0);
 await expect(page.locator('[data-grid-item="board"]').getByRole('button',{name:'Kameras',exact:true})).toHaveCount(1);
}

test('selects USB and two phone views on the tablet and preserves isolated zoom and lens calibrations',async({browser,page,context,baseURL},testInfo)=>{
 test.setTimeout(180000);
 await startUsbMatch(page,context);
 const phones:Array<{context:BrowserContext;page:Page}>=[];
 try{
  phones.push(await addPhone(browser,page,baseURL!,'iPhone links'));
  phones.push(await addPhone(browser,page,baseURL!,'Android rechts'));
  await expect(page.getByTestId('connected-camera-count')).toHaveText('3');
  await page.screenshot({path:testInfo.outputPath('board-camera-controls.png')});
  await selectCamera(page,'Grafik');
  await page.getByRole('button',{name:/^Kameras/}).first().click();
  await setSwitch(page.getByRole('switch',{name:'Share media',exact:true}),false);
  await page.keyboard.press('Escape');
  const gameUrl=page.url();const slots=await page.locator('[data-visit-slot]').allTextContents();
  const settingsA=await openSettings(page,'iPhone links');
  await expect(settingsA.getByText('iPhone links',{exact:true})).toBeVisible();
  await adjust(settingsA,'Kamera-Zoom','ArrowRight',1.05);await lens(settingsA,1,phones[0].page,page);
  await closeSettings(settingsA);
  await page.getByRole('button',{name:'Kameras',exact:true}).click();
  await page.getByRole('button',{name:'Kamera trennen: iPhone links',exact:true}).click();
  const disconnect=page.getByRole('dialog').filter({has:page.getByRole('heading',{name:'Kamera trennen?',exact:true})});
  await expect(disconnect).toContainText('iPhone links');
  await disconnect.getByRole('button',{name:'Nein',exact:true}).click();
  await expect(disconnect).toBeHidden();
  await expect(page.getByTestId('live-board-feed')).toBeVisible();
  const settingsB=await openSettings(page,'Android rechts');
  await expect(settingsB.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toHaveAttribute('aria-valuenow','1');
  await adjust(settingsB,'Kamera-Zoom','ArrowRight',1.05);await adjust(settingsB,'Kamera-Zoom','ArrowRight',1.1);await lens(settingsB,-2);
  await closeSettings(settingsB);
  const settingsUsb=await openSettings(page,USB_LABEL);
  await expect(settingsUsb).toContainText(USB);
  await expect(settingsUsb.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toHaveAttribute('aria-valuenow','1');
  for(const value of [1.05,1.1,1.15])await adjust(settingsUsb,'Kamera-Zoom','ArrowRight',value);
  await lens(settingsUsb,3);await closeSettings(settingsUsb);
  // Reopening, switching and even a mounted phone's reload must not transplant another lens.
  for(const [name,zoom,lensValue] of [['iPhone links',1.05,1],['Android rechts',1.1,-2],[USB_LABEL,1.15,3]] as const){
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
  await expect(page.getByRole('switch',{name:'Share media',exact:true})).not.toBeChecked();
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
  await expect(settings.getByRole('alert').filter({hasText:'Dieses Gerät ist nicht verbunden.'})).toBeVisible();
  for(const slider of await settings.getByRole('slider').all())await expect(slider).toBeDisabled();
  await expect(settings.getByRole('button',{name:/^Kamera (starten|beenden)$/})).toBeDisabled();
  await expect(settings.getByRole('heading',{name:'Kameraeinstellungen · Montiertes iPhone',exact:true})).toBeVisible();
  await expect(page.getByTestId('selected-camera-name')).toHaveText('Montiertes iPhone');
  await closeSettings(settings);
  const usb=await openSettings(page,USB_LABEL);
  await expect(usb.getByRole('slider',{name:'Kamera-Zoom',exact:true})).toHaveAttribute('aria-valuenow','1');
  await expect(usb.getByText('Gespeicherte Linsenkorrektur: 0',{exact:true})).toBeVisible();
  await closeSettings(usb);
 }finally{await phone.context.close();}
});


test('recovers a paused inference video, verifies the empty board and refreshes the calibration still',async({page,context},info)=>{
 test.setTimeout(120000);
 await startUsbMatch(page,context);
 await selectCamera(page,USB_LABEL);
 const source=page.getByTestId('ipad-camera-preview');
 await showScene(page,'darts');
 await expect(page.getByRole('button',{name:/Wurf 3 korrigieren:/})).toBeVisible({timeout:30000});
 await page.getByRole('button',{name:'Weiter',exact:true}).click();
 await expect(page.locator('[data-waiting="true"]')).toBeVisible();
 await source.evaluate((v:HTMLVideoElement)=>v.pause());
 await showScene(page,'empty');
 await expect.poll(()=>source.evaluate((v:HTMLVideoElement)=>v.paused)).toBe(false);
 await expect(page.locator('[data-waiting="true"]')).toHaveCount(0,{timeout:15000});
 const slots=await page.locator('[data-visit-slot]').allTextContents();
 const dialog=await openSettings(page,USB_LABEL);
 await dialog.getByRole('button',{name:'Kalibrierung starten',exact:true}).click();
 await expect(dialog.getByText(/Kalibrierungs-Standbild/)).toBeVisible();
 const pixels=()=>dialog.getByTestId('camera-settings-preview').locator('canvas').evaluate((c:HTMLCanvasElement)=>c.toDataURL());
 const empty=await pixels();
 await showScene(page,'darts');
 await dialog.getByRole('button',{name:'Kalibrierungsbild erneuern',exact:true}).click();
 await expect.poll(pixels).not.toBe(empty);
 const darts=await pixels();
 await source.evaluate((v:HTMLVideoElement)=>v.pause());
 await showScene(page,'empty');
 await dialog.getByRole('button',{name:'Kalibrierungsbild erneuern',exact:true}).click();
 await expect.poll(pixels).not.toBe(darts);
 expect(await page.locator('[data-visit-slot]').allTextContents()).toEqual(slots);
 await dialog.screenshot({path:info.outputPath('fresh-calibration-still.png')});
 await dialog.getByRole('button',{name:'Kalibrierung abbrechen',exact:true}).click();
 await closeSettings(dialog);
});


test('private iPhone settings work without VideoEncoder and both cameras must freshly confirm an empty board',async({browser,page,context,baseURL},info)=>{
 test.setTimeout(180000);
 await startUsbMatch(page,context);
 const phone=await addPhone(browser,page,baseURL!,'iPhone ohne Encoder',true);
 try{
  const dialog=await openSettings(page,'iPhone ohne Encoder',true);
  const photo=dialog.getByTestId('camera-settings-fallback');
  await expect(photo).toBeVisible({timeout:15000});
  await expect.poll(()=>photo.evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBeGreaterThanOrEqual(960);
  expect(await phone.page.evaluate(()=>typeof VideoEncoder)).toBe('undefined');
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
  try { const response=await stranger.request.get((await livePhoto.getAttribute('src'))!);expect(response.status()).toBe(403); }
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

test('owner can explicitly confirm a blocked empty board without changing points',async({page,context},info)=>{
 await startUsbMatch(page,context);await showScene(page,'darts');
 await expect(page.locator('[data-visit-slot]').nth(2)).not.toContainText('—',{timeout:30000});
 await page.getByRole('button',{name:'Weiter',exact:true}).click();
 const confirm=page.getByRole('button',{name:'Board ist leer',exact:true});await expect(confirm).toBeVisible();
 const scores=await page.locator('[data-player="Ben"]').innerText();
 await confirm.click();const dialog=page.getByRole('dialog',{name:'Leere Scheibe bestätigen',exact:true});
 await dialog.screenshot({path:info.outputPath('manual-empty-confirmation.png')});
 await dialog.getByRole('button',{name:'Board ist leer bestätigen',exact:true}).click();
 await expect(confirm).toHaveCount(0);expect(await page.locator('[data-player="Ben"]').innerText()).toBe(scores);
 await page.waitForTimeout(1200);await expect(page.locator('[data-visit-slot]').first()).toContainText('—');
});
