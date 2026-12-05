import {openCameraMenu} from './cameraMenuHelpers';
import {openCollectionTab} from './collectionHelpers';
import {expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import {test,operatorKey} from './dartbrain-fixtures';
import {installFakeCamera,showScene} from './fakeCamera';
import {clickT20,clickS20,clickD20,setupLocalMatch,submitVisit} from './appHelpers';

function wav(){const a=Buffer.alloc(44+16000);a.write('RIFF');a.writeUInt32LE(a.length-8,4);a.write('WAVEfmt ',8);a.writeUInt32LE(16,16);a.writeUInt16LE(1,20);a.writeUInt16LE(1,22);a.writeUInt32LE(8000,24);a.writeUInt32LE(16000,28);a.writeUInt16LE(2,32);a.writeUInt16LE(16,34);a.write('data',36);a.writeUInt32LE(16000,40);for(let n=0;n<8000;n++)a.writeInt16LE(Math.round(Math.sin(n*2*Math.PI*440/8000)*8000),44+n*2);return a;}

test('does not show an activation warning when the audio context starts already running', async ({page}) => {
 await page.addInitScript(() => {
  // Some browser/site autoplay policies start a context in running state without a transition.
  const state=window as unknown as {__audioAlreadyRunning?:object};
  window.AudioContext=class {
   state='running'; currentTime=0; onstatechange:unknown=null;
   constructor(){state.__audioAlreadyRunning=this;}
  } as unknown as typeof AudioContext;
 });
 const headers={Authorization:'Bearer '+operatorKey};
 const sound=await (await page.request.post('/api/dartbrain/assets?kind=sound',{headers:{...headers,'Content-Type':'audio/wav'},data:wav()})).json();
 const current=await page.request.get('/api/dartbrain/effects');
 expect((await page.request.put('/api/dartbrain/effects',{headers:{...headers,'If-Match':current.headers().etag},data:{giphyApiKey:'',rules:[{id:'audio',match:{kind:'ring',value:'T'},sound,visual:null}]}})).ok()).toBe(true);
 await setupLocalMatch(page,['Ben'],501);
 expect(await page.evaluate(() => (window as unknown as {__audioAlreadyRunning?:object}).__audioAlreadyRunning !== undefined)).toBe(true);
 await expect(page.getByText('Für Ton einmal den Bildschirm berühren. Lautstärke am Gerät steuern.', {exact:true})).toHaveCount(0);
});

test('automatically plays sound at device gain and recovers after suspension or a stalled clock',async({page},info)=>{
 await page.addInitScript(()=>{
  localStorage.setItem('dartbrain.play.advance','off');localStorage.setItem('dartbrain.play.effects','off');localStorage.setItem('dartbrain.effectVolume','0');
  const state=window as unknown as {__audio?:AudioContext;__sounds:number;__audioSession:{type:string};__frozenClock?:number;__suspends:number};state.__sounds=0;state.__suspends=0;state.__audioSession={type:'auto'};
  Object.defineProperty(navigator,'audioSession',{value:state.__audioSession,configurable:true});
  const Base=window.AudioContext;window.AudioContext=class extends Base {constructor(){super();state.__audio=this;}
    get currentTime(){return state.__frozenClock??super.currentTime;}
    async suspend(){state.__suspends++;await super.suspend();}
    async resume(){state.__frozenClock=undefined;await super.resume();}
    createBufferSource(){const node=super.createBufferSource(),start=node.start.bind(node);node.start=((...args:Parameters<AudioBufferSourceNode['start']>)=>{if((node.buffer?.length??0)>100)state.__sounds++;start(...args);}) as typeof node.start;return node;}};
 });
 const headers={Authorization:'Bearer '+operatorKey};
 const sound=await (await page.request.post('/api/dartbrain/assets?kind=sound',{headers:{...headers,'Content-Type':'audio/wav'},data:wav()})).json();
 const current=await page.request.get('/api/dartbrain/effects');
 expect((await page.request.put('/api/dartbrain/effects',{headers:{...headers,'If-Match':current.headers().etag},data:{giphyApiKey:'',rules:[{id:'audio',match:{kind:'ring',value:'T'},sound,visual:null}]}})).ok()).toBe(true);
 await setupLocalMatch(page,['Ben'],501);
 await expect(page.getByRole('button',{name:/Ton (einschalten|aktivieren|testen)/})).toHaveCount(0);
 await clickT20(page);
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {__sounds:number}).__sounds)).toBe(1);
 expect(await page.evaluate(()=>localStorage.getItem('dartbrain.effectVolume'))).toBe('0');
 expect(await page.evaluate(()=>(window as unknown as {__audioSession:{type:string}}).__audioSession.type)).toBe('auto');
 await page.evaluate(()=>(window as unknown as {__audio:AudioContext}).__audio.suspend());
 await clickT20(page);
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {__sounds:number}).__sounds)).toBe(2);
 // Let the real decoded sound finish before simulating Safari's running-but-frozen clock.
 const before=await page.evaluate(()=>(window as unknown as {__audio:AudioContext}).__audio.currentTime);
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {__audio:AudioContext}).__audio.currentTime)).toBeGreaterThan(before+1.1);
 const frozen=await page.evaluate(()=>{const state=window as unknown as {__audio:AudioContext;__frozenClock?:number};return state.__frozenClock=state.__audio.currentTime;});
 await clickT20(page);
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {__sounds:number}).__sounds)).toBe(4);
 expect(await page.evaluate(()=>(window as unknown as {__suspends:number}).__suspends)).toBe(2);
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {__audio:AudioContext}).__audio.currentTime)).toBeGreaterThan(frozen);
 await page.screenshot({path:info.outputPath('audio-control.png')});
});

test('deletes a chosen middle dart through the points picker, preserves other throws, and persists after reload',async({page},info)=>{
 await page.addInitScript(()=>localStorage.setItem('dartbrain.play.advance','off'));
 await setupLocalMatch(page,['Ben'],501);await clickS20(page);await clickT20(page);await clickD20(page);
 await page.getByRole('button',{name:'Wurf 2 korrigieren: T20',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Wurf 2 korrigieren',exact:true});
 await dialog.getByRole('button',{name:'Punkte eingeben',exact:true}).click();
 await expect(dialog.getByRole('button',{name:'Miss',exact:true})).toBeVisible();
 await dialog.screenshot({path:info.outputPath('delete-next-to-miss.png')});
 await dialog.getByRole('button',{name:'Wurf löschen',exact:true}).click();
 await expect(page.locator('[data-visit-slot]').nth(0)).toContainText('S20');
 await expect(page.locator('[data-visit-slot]').nth(1)).toContainText('D20');
 await expect(page.locator('[data-visit-slot]').nth(2)).toContainText('—');
 await page.reload();await expect(page.locator('[data-visit-slot]').nth(1)).toContainText('D20');
 await expect(page.locator('[data-player="Ben"]')).toContainText('441');
});

test.use({mediaEnabled:true});
test('shows durable training images without live evidence, preserves them after reload, and excludes only a deleted dart label',async({page,context},info)=>{
 test.setTimeout(120000);
 await context.grantPermissions(['camera']);
 await page.addInitScript(()=>{localStorage.setItem('dartbrain.play.advance','off');localStorage.setItem('dartbrain.play.autoCamera','off');sessionStorage.setItem('dartbrain_e2e','1');});
 await installFakeCamera(page,{empty:fileURLToPath(new URL('../media/board-empty.jpg',import.meta.url)),darts:fileURLToPath(new URL('../media/board-three-darts.jpg',import.meta.url))},{devices:[{deviceId:'usb',label:'USB Training'}]});
 await page.request.post('/api/dartbrain/profiles',{data:{name:'Ben',avatarId:null}});
 await page.goto('/');await openCameraMenu(page);
 const cameras=page.getByRole('dialog',{name:'Kameras',exact:true});
 await cameras.getByRole('button',{name:'USB-Kamera auf diesem Gerät verwenden',exact:true}).click();
 await expect(cameras.getByLabel('Kamera auf diesem Gerät',{exact:true})).toBeEnabled({timeout:30000});
 await cameras.getByLabel('Kamera auf diesem Gerät',{exact:true}).selectOption({label:'USB Training'});
 await expect(cameras.getByTestId('camera-settings-preview')).toBeVisible();
 await cameras.getByRole('button',{name:'Kameras schließen',exact:true}).click();
 await page.getByRole('button',{name:'Spielen',exact:true}).click();await page.getByRole('group',{name:'Spieler auswählen'}).getByRole('button',{name:'Ben',exact:true}).click();await page.getByRole('button',{name:/^(?:Spiel erstellen|Start Match)$/}).click();await page.waitForURL('**/match/**');
 await openCollectionTab(page);
 await page.getByRole('button',{name:'Neue Session',exact:true}).click();const create=page.getByRole('dialog',{name:'Neue Sammelsession',exact:true});
 await create.getByLabel('Sessionname',{exact:true}).fill('Training-Bilder');await create.getByRole('button',{name:'Session erstellen',exact:true}).click();
 await expect(create).toHaveCount(0);
 await page.getByRole('dialog',{name:'Kameras',exact:true}).getByRole('button',{name:'Kameras schließen',exact:true}).click();
 // Deliberately unavailable transient JPEG evidence. Original training capture remains real.
 await page.evaluate(()=>{(window as unknown as {__scorer:{captureStill:()=>Promise<null>}}).__scorer.captureStill=async()=>null;});
 await showScene(page,'darts');await expect(page.getByRole('button',{name:/Wurf 3 korrigieren:/})).toBeVisible({timeout:30000});
 const images=page.locator('[data-testid="dart-evidence"] img');await expect(images).toHaveCount(3,{timeout:20000});
 await expect.poll(()=>images.evaluateAll(list=>list.every(i=>(i as HTMLImageElement).complete&&(i as HTMLImageElement).naturalWidth===960))).toBe(true);
 const urls=await images.evaluateAll(list=>list.map(i=>(i as HTMLImageElement).src));expect(urls.every(u=>u.includes('/training/samples/'))).toBe(true);
 const sample=await (await page.request.get(urls[0].replace(/\/image$/,''))).json();
 const original=await (await page.request.get(urls[0])).body();
 await page.screenshot({path:info.outputPath('saved-training-thumbnails.png')});
 await showScene(page,'empty');
 await page.reload();await expect(page.locator('[data-testid="dart-evidence"] img')).toHaveCount(3,{timeout:20000});
 await page.getByRole('button',{name:/Wurf 1 korrigieren:/}).click();const review=page.getByRole('dialog',{name:'Wurf 1 korrigieren',exact:true});
 await review.getByRole('button',{name:'Wurf löschen',exact:true}).click();
 const headers={Authorization:'Bearer '+operatorKey};
 const image=await (await page.request.get('/api/dartbrain/training/images/'+sample.imageId,{headers})).json();
 const withdrawn=image.labels.filter((l:{dartId?:string})=>l.dartId===sample.dartId);expect(withdrawn.length).toBeGreaterThan(0);
 expect(withdrawn.every((l:{excluded:boolean})=>l.excluded)).toBe(true);
 expect((await (await page.request.get(urls[0])).body()).equals(original)).toBe(true);
 expect((await page.request.get(urls[0])).ok()).toBe(true);
 // Earlier visits also load their originals after recording has stopped and the tab reloads.
 await openCollectionTab(page);
 const collection=page.getByRole('dialog',{name:'Kameras',exact:true});
 await collection.getByRole('button',{name:'Aufnahme pausieren',exact:true}).click();
 await collection.getByRole('button',{name:'Kameras schließen',exact:true}).click();
 await submitVisit(page);
 await page.getByRole('button',{name:'Zurück',exact:true}).click();
 await expect(images).toHaveCount(2,{timeout:20000});
 expect(await images.evaluateAll(nodes=>nodes.map(node=>(node as HTMLImageElement).src))).toEqual(urls.slice(1));
 await page.reload();
 await page.getByRole('button',{name:'Zurück',exact:true}).click();
 await expect(images).toHaveCount(2,{timeout:20000});
 await expect.poll(()=>images.evaluateAll(nodes=>nodes.every(node=>(node as HTMLImageElement).naturalWidth===960))).toBe(true);
 await page.screenshot({path:info.outputPath('archived-visit-after-reload.png')});
});

test('removes a historical throw from the points picker and keeps the recalculated score after reload',async({page},info)=>{
 await page.addInitScript(()=>localStorage.setItem('dartbrain.play.advance','off'));
 await setupLocalMatch(page,['Ben'],501);await clickS20(page);await clickT20(page);await clickD20(page);await submitVisit(page);
 await page.getByRole('button',{name:'Zurück',exact:true}).click();
 await page.getByRole('button',{name:'Wurf 2 korrigieren: T20',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Ben · Dart 2',exact:true});
 await expect(dialog.getByRole('button',{name:'Miss',exact:true})).toBeVisible();
 await expect(dialog.getByRole('button',{name:'Wurf löschen',exact:true})).toBeVisible();
 await dialog.screenshot({path:info.outputPath('history-delete.png')});
 await dialog.getByRole('button',{name:'Wurf löschen',exact:true}).click();
 await expect(page.locator('[data-visit-slot]').nth(1)).toContainText('D20');
 await page.getByRole('button',{name:'Weiter',exact:true}).click();
 await expect(page.locator('[data-player="Ben"]')).toContainText('441');
 await page.reload();await expect(page.locator('[data-player="Ben"]')).toContainText('441');
});
