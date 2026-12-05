import { expect, type Page } from '@playwright/test';
import { operatorKey, test } from './dartbrain-fixtures';

const headers = { Authorization: 'Bearer ' + operatorKey };
const gif = Buffer.from('R0lGODlhAgACAIEAAAAA/wAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAKAAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBKAABACwAAAAAAgACAIEAgAAAAAAAAAAAAAAIBgABCAQQEAA7', 'base64');

// A three-second GIF leaves enough time to inspect playback and explicitly cancel it.
for (let index = 0; index < gif.length - 7; index++) {
  if (gif[index] === 0x21 && gif[index + 1] === 0xf9 && gif[index + 2] === 4) gif.writeUInt16LE(150, index + 4);
}

function soundWav(seconds=1) {
  const wav = Buffer.alloc(44 + 16000*seconds);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(16000*seconds, 40);
  return wav;
}

async function putEffects(page: Page, data: unknown) {
  const current = await page.request.get('/api/dartbrain/effects');
  const response = await page.request.put('/api/dartbrain/effects', {
    headers: { ...headers, 'If-Match': current.headers().etag }, data,
  });
  expect(response.ok(), await response.text()).toBe(true);
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click();
  return page.getByTestId('dartbrain-settings-page');
}

async function metadataFixture(page: Page) {
  await page.route('**/api/dartbrain/giphy/*', route => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    return route.fulfill({ json: { id, title: 'Imported ' + id, credit: 'Fixture',
      url: 'https://media4.giphy.com/media/' + id + '/giphy.gif' } });
  });
  await page.route('https://media4.giphy.com/**', route => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'image/gif', body: gif,
  }));
}

test('imports GIPHY identifiers without an app key and plays/cancels original GIF previews while keeping local sound', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await metadataFixture(page);
  await page.goto('/');
  await page.setExtraHTTPHeaders(headers);
  const sound = await (await page.request.post('/api/dartbrain/assets?kind=sound', {
    headers: { ...headers, 'Content-Type': 'audio/wav' }, data: soundWav(),
  })).json();
  expect(sound.kind).toBe('asset');
  const rules = [{ id: 'imported', match: { kind: 'ring', value: 'T' },
    sound, visual: { kind: 'giphy', ids: ['ImportedA', 'ImportedB'] } }];
  await putEffects(page, { rules, giphyApiKey: '' });
  const backup = await (await page.request.get('/api/dartbrain/backup', { headers })).json();
  expect(JSON.stringify(backup)).not.toContain('giphyApiKey');
  await putEffects(page, { rules: [], giphyApiKey: '' });
  const dialog = await openSettings(page);
  await dialog.getByRole('tab', { name: 'Sicherung', exact: true }).click();
  await dialog.getByLabel('Sicherungsdatei auswählen').setInputFiles({
    name: 'imported-effects.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  });
  await dialog.getByLabel('Treffer-Effekte übernehmen', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Auswahl importieren', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Import abgeschlossen' })).toBeVisible();
  await dialog.getByRole('tab', { name: 'Treffer-Effekte', exact: true }).click();
  await expect(dialog.getByText('Gespeicherte und importierte GIFs werden direkt von GIPHY geladen.', { exact: false })).toBeVisible();
  const card = dialog.getByLabel('Regel 1', { exact: true });
  const thumb = card.locator('.effect-thumb img');
  await expect(thumb).toHaveAttribute('src', 'https://media4.giphy.com/media/ImportedA/giphy.gif');
  await expect.poll(() => thumb.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(2);
  await card.getByRole('button', { name: 'GIF 2 von 2', exact: true }).click();
  await expect(thumb).toHaveAttribute('src', 'https://media4.giphy.com/media/ImportedB/giphy.gif');
  await expect.poll(() => thumb.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(2);
  await card.getByRole('button', { name: 'Imported ImportedB abspielen', exact: true }).click();
  const preview = card.getByTestId('dart-effect-inline');
  await expect(preview.locator('img').first()).toHaveAttribute('data-source', 'https://media4.giphy.com/media/ImportedB/giphy.gif');
  await expect.poll(() => preview.locator('img').first().evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(2);
  await expect(preview).toBeVisible();
  await card.getByRole('button', { name: 'Vorschau stoppen', exact: true }).click();
  await expect(preview).toHaveCount(0);
  // The combined preview still requests its original local audio; metadata needs no API key.
  const audio = page.waitForRequest(request => new URL(request.url()).pathname === sound.url);
  await card.getByRole('button', { name: 'Vorschau', exact: true }).click();
  await audio;
  await expect(preview).toBeVisible();
  await expect(preview).toHaveCount(0, { timeout: 9000 });
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog.getByText('Treffer-Effekte gespeichert.')).toBeVisible();
  const saved = await (await page.request.get('/api/dartbrain/effects')).json();
  expect(saved).toEqual({ rules, giphyApiKey: '' });
  await dialog.screenshot({ path: testInfo.outputPath('imported-giphy-desktop.png') });
  await dialog.getByRole('button', { name: 'Zurück', exact: true }).click();
  await page.reload();
  const reopened = await openSettings(page);
  await reopened.getByRole('tab', { name: 'Treffer-Effekte', exact: true }).click();
  await expect(reopened.locator('.effect-thumb img')).toBeVisible();
  await expect.poll(() => reopened.locator('.effect-thumb img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(2);
});

test('falls back after rejected keys and accepts a locally saved app key for direct playback', async ({ page }) => {
  await metadataFixture(page);
  await page.route('https://api.giphy.com/**', route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('api_key') !== 'fixture-valid-key') return route.fulfill({ status: 403, headers: { 'Access-Control-Allow-Origin': '*' } });
    return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { data: {
      id: 'ImportedA', title: 'Resolved imported GIF', images: { original: { url: 'https://media.giphy.com/provider-original.gif' } },
    } } });
  });
  await page.route('https://media.giphy.com/**', route => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'image/gif', body: gif }));
  await page.goto('/');
  await page.setExtraHTTPHeaders(headers);
  const rules = [{ id: 'imported', match: { kind: 'ring', value: 'T' }, sound: null, visual: { kind: 'giphy', id: 'ImportedA' } }];
  await putEffects(page, { rules, giphyApiKey: 'fixture-rejected-key' });
  const dialog = await openSettings(page);
  await dialog.getByRole('tab', { name: 'Treffer-Effekte', exact: true }).click();
  const card = dialog.getByLabel('Regel 1', { exact: true });
  await expect(card.locator('.effect-thumb img')).toHaveAttribute('src', 'https://media4.giphy.com/media/ImportedA/giphy.gif');
  await expect.poll(() => card.locator('.effect-thumb img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(2);
  await card.getByRole('button', { name: 'Vorschau', exact: true }).click();
  await expect(card.getByTestId('dart-effect-inline').locator('img').first()).toHaveAttribute('data-source', 'https://media4.giphy.com/media/ImportedA/giphy.gif');
  await card.getByRole('button', { name: 'Vorschau stoppen', exact: true }).click();
  await dialog.getByLabel('GIPHY-App-Schlüssel (optional)', { exact: true }).fill('fixture-valid-key');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog.getByText('Treffer-Effekte gespeichert.')).toBeVisible();
  await expect(card.locator('.effect-thumb img')).toHaveAttribute('src', 'https://media.giphy.com/provider-original.gif');
  await expect(card.locator('iframe')).toHaveCount(0);
  await card.getByRole('button', { name: 'Vorschau', exact: true }).click();
  await expect(card.getByTestId('dart-effect-inline').locator('img').first()).toHaveAttribute('data-source', 'https://media.giphy.com/provider-original.gif');
  await expect(card.getByTestId('dart-effect-inline')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Zurück', exact: true }).click();
  await page.reload();
  const reopened = await openSettings(page);
  await reopened.getByRole('tab', { name: 'Treffer-Effekte', exact: true }).click();
  await expect(reopened.getByLabel('GIPHY-App-Schlüssel (optional)', { exact: true })).toHaveValue('fixture-valid-key');
});

test('holds the non-repeating GIF final frame until a longer real audio buffer ends',async({page},info)=>{
 await page.addInitScript(()=>{
  const state=window as unknown as {__tailStarted:boolean;__tailEnded:boolean};state.__tailStarted=false;state.__tailEnded=false;
  const Base=window.AudioContext;window.AudioContext=class extends Base{
   createBufferSource(){const node=super.createBufferSource(),start=node.start.bind(node);
    node.start=((...args:Parameters<AudioBufferSourceNode['start']>)=>{if((node.buffer?.duration??0)>4){state.__tailStarted=true;node.addEventListener('ended',()=>state.__tailEnded=true,{once:true});}start(...args);}) as typeof node.start;return node;}
  };
 });
 await metadataFixture(page);await page.goto('/');await page.setExtraHTTPHeaders(headers);
 const sound=await(await page.request.post('/api/dartbrain/assets?kind=sound',{headers:{...headers,'Content-Type':'audio/wav'},data:soundWav(5)})).json();
 await putEffects(page,{giphyApiKey:'',rules:[{id:'tail',match:{kind:'ring',value:'T'},sound,visual:{kind:'giphy',id:'Tail'}}]});
 const dialog=await openSettings(page);await dialog.getByRole('tab',{name:'Treffer-Effekte',exact:true}).click();
 const card=dialog.getByLabel('Regel 1',{exact:true});await card.getByRole('button',{name:'Vorschau',exact:true}).click();
 const preview=card.getByTestId('dart-effect-inline');await expect(preview).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {__tailStarted:boolean}).__tailStarted)).toBe(true);
 const frame=()=>preview.locator('img').first().screenshot();
 const first=await frame();await page.waitForTimeout(3300);await expect(preview).toBeVisible();
 const last=await frame();expect(last.equals(first)).toBe(false);await page.waitForTimeout(400);expect((await frame()).equals(last)).toBe(true);
 expect(await page.evaluate(()=>(window as unknown as {__tailEnded:boolean}).__tailEnded)).toBe(false);
 await card.screenshot({path:info.outputPath('gif-last-frame-audio-tail.png')});
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {__tailEnded:boolean}).__tailEnded)).toBe(true);
 await expect(preview).toHaveCount(0);
});
