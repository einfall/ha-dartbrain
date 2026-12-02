import { fileURLToPath } from 'node:url';
import {execFileSync} from 'node:child_process';
import { expect, type Page } from '@playwright/test';
import { operatorKey, test } from './dartbrain-fixtures';
import { pairingCode, setSwitch, setupLocalMatch, skipOnboarding, startScorerCamera } from './appHelpers';
import { installFakeCamera,showScene,scan } from './fakeCamera';

test.use({mediaEnabled:true});

async function enableTraining(page: Page) {
  await page.setExtraHTTPHeaders({Authorization:'Bearer '+operatorKey});
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Einstellungen',exact:true });
  await dialog.getByRole('tab',{name:'Training',exact:true}).click();
  const toggle = dialog.getByRole('switch', { name: /Trainingsbilder lokal speichern/i });
  await expect(toggle).not.toBeChecked();
  await setSwitch(toggle, true);
  const saved = page.waitForResponse(r => r.url().endsWith('/training/sessions') && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await dialog.getByRole('tab',{name:'Spiel',exact:true}).click();
  await setSwitch(dialog.getByRole('switch',{name:'Nach drei Darts automatisch weiter'}),false);
  await page.keyboard.press('Escape');
}

test('stores the winning model frame and attaches the tip marked on that original photo', async ({ browser, page, baseURL }) => {
  test.setTimeout(75_000);
  const cameraContext = await browser.newContext({ baseURL, permissions: ['camera'] });
  try {
    await setupLocalMatch(page, ['Ben'], 301);
    await enableTraining(page);
    await skipOnboarding(cameraContext);
    const camera = await cameraContext.newPage();
    const photo = fileURLToPath(new URL('../media/board-three-darts.jpg', import.meta.url));
    await installFakeCamera(camera, { darts: photo });
    await camera.goto('/scorer?e2e=1');
    await page.getByRole('button', { name: 'Kameras' }).first().click();
    await page.getByRole('button', { name: 'Pair scoring device' }).click();
    await camera.getByPlaceholder('CODE').fill((await pairingCode(page).innerText()).trim());
    await camera.getByRole('button', { name: 'Pair', exact: true }).click();
    await expect(camera.getByTestId('scorer-status')).toHaveText('Scoring for a player');
    await page.keyboard.press('Escape');
    await startScorerCamera(camera);
    await expect(page.getByRole('button',{name:/Wurf 3 korrigieren: S20/})).toBeVisible({timeout:45_000});

    const statusReply=await page.request.get('/api/dartbrain/training/status',{headers:{Authorization:'Bearer '+operatorKey}});
    expect(statusReply.ok()).toBe(true);
    const status=await statusReply.json();
    await expect.poll(async()=>{const r=await page.request.get('/api/dartbrain/training/status',{headers:{Authorization:'Bearer '+operatorKey}});return (await r.json()).images;}).toBeGreaterThan(0);
    await page.getByRole('button',{name:'Bildsammlung aktiv',exact:true}).click();
    await page.getByRole('button',{name:'Training öffnen',exact:true}).click();
    const training=page.getByRole('dialog',{name:'Einstellungen',exact:true});
    await training.getByRole('checkbox',{name:/Neue Sammlung ·/}).check();
    await training.getByRole('button',{name:'Datensatzstand sichern',exact:true}).click();
    const snapshot=page.getByRole('dialog',{name:'Datensatzversion sichern'});
    await snapshot.getByLabel('Datensatzname',{exact:true}).fill('Automatisch übernommen');
    await snapshot.getByRole('button',{name:'Datensatz speichern',exact:true}).click();
    await expect(snapshot).toBeHidden();
    const download=page.waitForEvent('download');
    await training.getByRole('link',{name:'Datensatz als ZIP exportieren',exact:true}).click();
    const readable=await (await download).createReadStream();expect(readable).toBeTruthy();
    const chunks:Buffer[]=[];for await(const chunk of readable!)chunks.push(Buffer.from(chunk));
    const summary=JSON.parse(execFileSync('python3',['-c',`import sys,zipfile,io,json,hashlib
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
 assert z.testzip() is None
 rows=[json.loads(line) for line in z.read('manifest.jsonl').splitlines()]
 assert rows and all(row['review']=='automatic' for row in rows)
 assert all(label['origin']=='model' for row in rows for label in row['labels'])
 assert all(hashlib.sha256(z.read(row['image'])).hexdigest()==row['sha256'] for row in rows)
 print(json.dumps({'images':len(rows)}))`],{input:Buffer.concat(chunks),encoding:'utf8'}));
    expect(summary.images).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    const sampleLoaded = page.waitForResponse(r => /\/training\/samples\/[^/]+$/.test(r.url()) && r.status() === 200,{timeout:20_000});
    await page.getByRole('button', { name: /^Wurf 2 korrigieren:/ }).click();
    const loaded = await sampleLoaded;
    const original = await loaded.json();
    const photoResponse = await page.request.get(loaded.url() + '/image');
    expect(photoResponse.ok()).toBe(true);
    const png = await photoResponse.body();
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(original.metadata.modelSize);
    expect(png.readUInt32BE(20)).toBe(original.metadata.modelSize);
    expect(original.annotatedTip).toBeNull();
    expect(original.reviewStatus).toBe('unreviewed');
    expect((await camera.request.get(loaded.url())).status()).toBe(404);

    const review = page.getByRole('dialog', { name: 'Wurf 2 korrigieren' });
    const image = review.getByTestId('dart-review-image');
    await expect(image).toBeVisible();
    const exact = review.getByTestId('dart-review-exact');
    const bounds = await exact.boundingBox();
    if (!bounds) throw new Error('Review photo is not visible');
    await exact.click({ position: { x: bounds.width * .48, y: bounds.height * .52 } });
    await review.getByRole('button', { name: 'Markierung übernehmen' }).click();
    await expect.poll(async () => (await (await page.request.get(loaded.url())).json()).annotatedTip).not.toBeNull();
    const updated = await (await page.request.get(loaded.url())).json();
    expect(updated.reviewStatus).toBe('tip_confirmed');
    expect(updated.predicted).toEqual(original.predicted);
    expect(updated.metadata).toEqual(original.metadata);
    expect(await (await page.request.get(loaded.url() + '/image')).body()).toEqual(png);
    await expect(page.locator('[data-visit-slot]')).toHaveCount(3);
    await page.reload();
    const reloaded=await (await page.request.get(loaded.url())).json();
    expect(reloaded.annotatedTip).toEqual(updated.annotatedTip);
    expect(reloaded.predicted).toEqual(original.predicted);
    // Snapshot labels stay frozen when the collection is corrected or explicitly removed.
    await page.getByRole('button',{name:'Bildsammlung aktiv',exact:true}).click();
    await page.getByRole('button',{name:'Training öffnen',exact:true}).click();
    const gameSlots=await page.locator('[data-visit-slot]').allTextContents();
    await training.getByRole('button',{name:'Bilder prüfen',exact:true}).click();
    const gallery=page.getByRole('dialog',{name:'Bilder prüfen',exact:true});
    await gallery.getByRole('button',{name:/Bild prüfen:/}).first().click();
    const editor=page.getByRole('dialog',{name:'Originalbild und Markierungen',exact:true});
    const mark=editor.getByRole('group',{name:'Spitze im vollständigen Originalbild markieren',exact:true});
    await mark.focus();await page.keyboard.press('ArrowRight');
    await editor.getByRole('button',{name:'Markierungen speichern',exact:true}).click();
    await expect.poll(async()=>{const r=await page.request.get('/api/dartbrain/training/images/'+original.imageId,{headers:{Authorization:'Bearer '+operatorKey}});return (await r.json()).revision;}).toBeGreaterThan(1);
    await editor.getByRole('checkbox',{name:'Verdeckt / Position unbekannt',exact:true}).check();
    await editor.getByRole('button',{name:'Markierungen speichern',exact:true}).click();
    await expect.poll(async()=>{const r=await page.request.get('/api/dartbrain/training/images/'+original.imageId,{headers:{Authorization:'Bearer '+operatorKey}});return (await r.json()).labels[0].visibility;}).toBe('occluded');
    await editor.getByRole('button',{name:'Bildeditor schließen',exact:true}).click();await expect(editor).toBeHidden();
    await gallery.getByRole('button',{name:'Bildprüfung schließen',exact:true}).click();await expect(gallery).toBeHidden();
    expect(await page.locator('[data-visit-slot]').allTextContents()).toEqual(gameSlots);
    await training.getByRole('button',{name:'Session löschen',exact:true}).click();
    const deletion=page.getByRole('dialog',{name:/Session ‚Neue Sammlung‘ mit/});
    await expect(deletion).toContainText('Automatisch übernommen');
    await deletion.getByRole('button',{name:'Nein',exact:true}).click();
    await expect(training.getByRole('button',{name:'Aufnahme pausieren',exact:true})).toBeVisible();
    await training.getByRole('button',{name:'Session löschen',exact:true}).click();
    await deletion.getByRole('button',{name:'Ja, löschen',exact:true}).click();
    await expect(deletion).toBeHidden();
    await expect(training.getByRole('link',{name:'Datensatz als ZIP exportieren',exact:true})).toBeVisible();
    const kept=await page.request.get('/api/dartbrain/training/datasets/'+(await (await page.request.get('/api/dartbrain/training/status',{headers:{Authorization:'Bearer '+operatorKey}})).json()).datasets[0].id+'/export',{headers:{Authorization:'Bearer '+operatorKey}});
    expect(kept.ok()).toBe(true);
    expect(await kept.body()).toEqual(Buffer.concat(chunks));
    expect(status.activeSessionId).toBeTruthy();
  } finally {
    await cameraContext.close();
  }
});

test('collects two camera views for the same scored darts and captures a missed throw without scoring another dart',async({browser,page,baseURL})=>{
 test.setTimeout(75_000);
 await setupLocalMatch(page,['Ben'],301);await enableTraining(page);
 const contexts=[];const cameras:Page[]=[];
 const headers={Authorization:'Bearer '+operatorKey};
 const status=async()=>{const r=await page.request.get('/api/dartbrain/training/status',{headers});expect(r.ok()).toBe(true);return r.json();};
 try{
  for(let n=0;n<2;n++){
   const context=await browser.newContext({baseURL,permissions:['camera']});contexts.push(context);await skipOnboarding(context);
   const camera=await context.newPage();cameras.push(camera);
   await installFakeCamera(camera,{darts:fileURLToPath(new URL('../media/board-three-darts.jpg',import.meta.url)),empty:fileURLToPath(new URL('../media/board-empty.jpg',import.meta.url))});
   await camera.goto('/scorer?e2e=1');await showScene(camera,'empty');
   await page.getByRole('button',{name:/^Kameras/}).first().click();
   await page.getByRole('button',{name:'Pair scoring device',exact:true}).click();
   await camera.getByPlaceholder('CODE').fill((await pairingCode(page).innerText()).trim());
   await camera.getByRole('button',{name:'Pair',exact:true}).click();
   await expect(camera.getByTestId('scorer-status')).toHaveText('Scoring for a player');
   await page.keyboard.press('Escape');
  }
  await Promise.all(cameras.map(camera=>startScorerCamera(camera)));
  await Promise.all(cameras.map(camera=>expect(camera.getByTestId('frame-info')).toContainText('0 tips')));
  await Promise.all(cameras.map(async camera=>{await showScene(camera,'darts');await scan(camera);}));
  await expect(page.getByRole('button',{name:/Wurf 3 korrigieren: S20/})).toBeVisible({timeout:45_000});
  await expect.poll(async()=> (await status()).images).toBeGreaterThanOrEqual(2);
  const sessionId=(await status()).activeSessionId;
  const imageList=async()=>{const r=await page.request.get('/api/dartbrain/training/sessions/'+sessionId+'/images',{headers});expect(r.ok()).toBe(true);return r.json();};
  await expect.poll(async()=>new Set((await imageList()).images.map((i:{cameraId:string})=>i.cameraId)).size).toBe(2);
  const images=(await imageList()).images;
  const views=new Map<string,Set<string>>();
  for(const image of images){
   expect(image.labels.filter((l:{excluded:boolean})=>!l.excluded).every((l:{origin:string})=>l.origin==='model')).toBe(true);
   for(const id of image.throwIds){if(!views.has(id))views.set(id,new Set());views.get(id)!.add(image.cameraId);}
  }
  expect([...views.values()].some(set=>set.size===2)).toBe(true);
  const scored=await page.locator('[data-visit-slot]').allTextContents();
  expect(scored).toHaveLength(3);
  const count=(await status()).images;
  await page.getByRole('button',{name:'Bildsammlung aktiv',exact:true}).click();
  await page.getByRole('button',{name:'Übersehenen Wurf sichern',exact:true}).click();
  await expect.poll(async()=> (await status()).images).toBeGreaterThan(count);
  await page.keyboard.press('Escape');
  expect(await page.locator('[data-visit-slot]').allTextContents()).toEqual(scored);
  await page.getByRole('button',{name:/^Wurf 2 korrigieren:/}).click();
  const review=page.getByRole('dialog',{name:'Wurf 2 korrigieren',exact:true});
  await expect(review.getByLabel('Kameraperspektive',{exact:true})).toBeVisible();
  await page.screenshot({path:'/data/dartbrain-training-artifacts/two-camera-review.png',fullPage:true});
 }finally{for(const context of contexts)await context.close();}
});
