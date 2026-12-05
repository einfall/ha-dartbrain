import {openCollectionTab} from './collectionHelpers';
import { expect } from '@playwright/test';
import { networkInterfaces } from 'node:os';
import { test, operatorKey } from './dartbrain-fixtures';
import { clickBoard, clickT20, clickT19, clickD12, clickD20, submitVisit, setupLocalMatch, selectLocalSetting, fillLocalSetting } from './appHelpers';

const gif = Buffer.from('R0lGODlhAgACAIEAAAAA/wAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAKAAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBKAABACwAAAAAAgACAIEAgAAAAAAAAAAAAAAIBgABCAQQEAA7', 'base64');
for (let i=0;i<gif.length-7;i++) if(gif[i]===0x21&&gif[i+1]===0xf9&&gif[i+2]===4)gif.writeUInt16LE(150,i+4);

test('plays one random checkout effect immediately, then shows this round and waits for next/end', async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.addInitScript(() => {
    localStorage.setItem('dartbrain.play.advance', 'on');
    localStorage.setItem('dartbrain.play.advanceSeconds', '1');
    const state = window as unknown as { playedEffects: number };
    state.playedEffects=0;
    const counted=new WeakSet<Element>();
    const selector='[data-testid="dart-effect-board"], [data-testid="dart-effect-overlay"]';
    new MutationObserver(records=>{
      for(const row of records)for(const node of row.addedNodes)if(node instanceof HTMLElement){
        const effects=node.matches(selector)?[node]:[...node.querySelectorAll(selector)];
        for(const effect of effects)if(!counted.has(effect)){counted.add(effect);state.playedEffects++;}
      }
    }).observe(document,{childList:true,subtree:true});
  });
  await page.route('**/api/dartbrain/giphy/*', route => {
    const id=new URL(route.request().url()).pathname.split('/').pop();
    return route.fulfill({ json:{title:id,credit:'Fixture',url:'https://media4.giphy.com/media/'+id+'/giphy.gif'} });
  });
  await page.route('https://media4.giphy.com/**',route=>route.fulfill({contentType:'image/gif',headers:{'Access-Control-Allow-Origin':'*'},body:gif}));
  const current=await page.request.get('/api/dartbrain/effects');
  const saved=await page.request.put('/api/dartbrain/effects',{headers:{Authorization:'Bearer '+operatorKey,'If-Match':current.headers().etag},data:{giphyApiKey:'',rules:[
    {id:'checkout',match:{kind:'game',value:'checkout'},sound:null,visual:{kind:'giphy',ids:['CheckoutA','CheckoutB']}},
    {id:'double',match:{kind:'ring',value:'D'},sound:null,visual:{kind:'giphy',ids:['DoubleA','DoubleB']}},
    {id:'leg',match:{kind:'game',value:'leg_won'},sound:null,visual:{kind:'giphy',ids:['LegA','LegB']}},
  ]}});expect(saved.ok()).toBe(true);
  await page.request.post('/api/dartbrain/profiles',{data:{name:'Ben',avatarId:null}});
  await page.goto('/');
  await page.getByRole('button',{name:'Spielen',exact:true}).click();
  await page.getByRole('group',{name:'Spieler auswählen'}).getByRole('button',{name:'Ben',exact:true}).click();
  await selectLocalSetting(page, 'Startpunktzahl', '501');
  await fillLocalSetting(page, 'Gewinnsätze', '2');
  await selectLocalSetting(page, 'Legs zum Sieg', '2');
  await page.getByRole('button',{name:/^(?:Spiel erstellen|Start Match)$/}).click();
  await page.waitForURL('**/match/**');
  const matchId=page.url().split('/match/')[1];
  const win=async()=>{
    for(let visit=0;visit<2;visit++){await clickT20(page);await clickT20(page);await clickT20(page);await submitVisit(page);}
    await clickT20(page);await clickT19(page);await clickD12(page);
  };
  const effect=page.locator('[data-testid="dart-effect-board"], [data-testid="dart-effect-overlay"]');
  const round=page.getByRole('dialog',{name:'🏆 Ben ist der Gewinner!',exact:true});
  await win();
  // No Weiter press: the hit itself starts exactly one random rule and one selected GIF.
  await expect(effect).toBeVisible();
  await expect(effect.locator('img').first()).toHaveAttribute('data-source',/Checkout[AB]/);
  await expect(round).toHaveCount(0);
  await expect(round).toBeVisible({timeout:15000});
  await expect(effect).toHaveCount(0);
  expect(await page.evaluate(()=>(window as unknown as {playedEffects:number}).playedEffects)).toBe(1);
  await expect(round.getByRole('img',{name:'Trefferverteilung nach Zahl'})).toHaveCount(0);
  await expect(round.getByRole('tab',{name:'Ben 🏆 0 Restpunkte'})).toHaveAttribute('aria-selected','true');
  const table=round.getByRole('table',{name:'Getroffene Felder von Ben'});
  for(const [field,count] of [['T20','7'],['T19','1'],['D12','1']])await expect(table.getByRole('row').filter({hasText:field}).getByRole('cell').last()).toHaveText(count);
  await page.waitForTimeout(1400);
  await expect(round).toBeVisible();
  await page.screenshot({path:info.outputPath('checkout-round-tablet.png')});
  await round.getByRole('button',{name:'Weiter',exact:true}).click();
  await expect(round).toHaveCount(0);
  await expect(page.locator('[data-player="Ben"]').getByText('501',{exact:true})).toBeVisible();
  await page.waitForTimeout(800);
  expect(await page.evaluate(()=>(window as unknown as {playedEffects:number}).playedEffects)).toBe(1);
  await win();
  await expect(round).toBeVisible({timeout:15000});
  await round.getByRole('button',{name:'Treffer prüfen / korrigieren',exact:true}).click();
  await expect(round).toHaveCount(0);
  await page.getByRole('button',{name:'Rundenübersicht öffnen',exact:true}).click();
  await expect(round).toBeVisible();
  await round.getByRole('button',{name:'Spiel beenden',exact:true}).click();
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(async()=> (await (await page.request.get('/api/dartbrain/watchable-matches')).json()).matches.some((m:{id:string})=>m.id===matchId)).toBe(false);
});

test('shows the final-round overview with effects disabled and saves a natural match win', async ({page},info)=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{localStorage.setItem('dartbrain.play.effects','off');localStorage.setItem('dartbrain.play.advance','off');});
  await setupLocalMatch(page,['Ben'],501);
  await clickBoard(page,500_000,970_000);
  await submitVisit(page);
  for(let visit=0;visit<2;visit++){await clickT20(page);await clickT20(page);await clickT20(page);await submitVisit(page);}
  await clickT20(page);await clickT19(page);await clickD12(page);
  const round=page.getByRole('dialog',{name:'🏆 Ben ist der Gewinner!',exact:true});
  await expect(round).toBeVisible();
  await expect(round.getByText('90 % Trefferquote',{exact:true})).toBeVisible();
  await expect(round.getByText(/9 von 10 Würfen auf der Scheibe/)).toBeVisible();
  const heatmap=round.getByRole('img',{name:'Treffer-Heatmap mit gemessenen Positionen'});
  await expect(heatmap.getByText('70 %',{exact:true})).toBeVisible();
  await expect(heatmap.locator('title').filter({hasText:'20: 7 von 10 Würfen'})).toHaveCount(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath('checkout-round-phone.png')});
  await round.getByRole('button',{name:'Spiel abschließen',exact:true}).click();
  await expect(round).toHaveCount(0);
  await expect(page.getByText(/Ben wins!/)).toBeVisible();
});

for (const confirm of [true, false]) test(`camera checkout confirmation can be ${confirm ? 'enabled' : 'disabled'}`, async ({ page }) => {
  test.setTimeout(60_000);
  // Use the real match server for scoring and submission. Only mark the pending winning
  // dart as camera-sourced, so this test isolates the checkout UI from vision inference.
  await page.routeWebSocket('**/ws', socket => {
    const server = socket.connectToServer();
    server.onMessage(raw => {
      const message = JSON.parse(String(raw));
      const checkout = message.view?.checkout;
      if (checkout) checkout.visit.darts.at(-1).detection = {};
      if (message.type === 'dart_hit' && message.hit.checkout) message.hit.source = 'camera';
      socket.send(JSON.stringify(message));
    });
  });
  await page.addInitScript(() => localStorage.setItem('dartbrain.play.advance', 'off'));
  await setupLocalMatch(page, ['Ben'], 501);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const option = page.getByRole('switch', { name: 'Kamera-Checkout zuerst prüfen' });
  await expect(option).not.toBeChecked();
  await option.check();
  if (!confirm) await option.uncheck();
  await page.getByRole('button', { name: 'Zurück', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(option).toBeChecked({ checked: confirm });
  await page.getByRole('button', { name: 'Zurück', exact: true }).click();
  for (let visit = 0; visit < 2; visit++) {
    await clickT20(page); await clickT20(page); await clickT20(page); await submitVisit(page);
  }
  await clickT20(page); await clickT19(page); await clickD12(page);
  const review = page.getByRole('dialog', { name: 'Kamera-Checkout prüfen' });
  const round = page.getByRole('dialog', { name: '🏆 Ben ist der Gewinner!', exact: true });
  if (confirm) {
    await expect(review.getByText('Dart 3 · D12')).toBeVisible();
    await expect(round).toBeHidden();
    await review.getByRole('button', { name: 'Würfe korrigieren' }).click();
    await expect(review).toBeHidden();
    await page.getByRole('button', { name: 'Checkout prüfen', exact: true }).click();
    await review.getByRole('button', { name: 'Checkout bestätigen' }).click();
  }
  await expect(round).toBeVisible();
  await expect(review).toBeHidden();
  await round.getByRole('button', { name: 'Spiel abschließen', exact: true }).click();
  await expect(page.getByText(/Ben wins!/)).toBeVisible();
});

test('creates and resumes an own collection from a non-admin LAN playing display and keeps its grant after restart',async({browser,baseURL,dartbrainServer},info)=>{
  const address=Object.values(networkInterfaces()).flat().find(a=>a?.family==='IPv4'&&!a.internal)?.address;
  test.skip(!address,'No separate LAN interface for the real non-admin browser case');
  const url=new URL(baseURL!);url.hostname=address!;
  const context=await browser.newContext({baseURL:url.origin,viewport:{width:1024,height:768}});
  try{
    const page=await context.newPage();
    const adminCheck=await page.request.get('/api/dartbrain/logging',{headers:{Origin:url.origin}});
    expect(adminCheck.status()).toBe(401);
    await setupLocalMatch(page,['Ben'],501);
    await openCollectionTab(page);
    const status=page.getByRole('dialog',{name:'Kameras',exact:true});
    await expect(status.getByText('Einstellungen sind nur auf freigegebenen Geräten verfügbar.',{exact:true})).toHaveCount(0);
    await expect(status.getByRole('heading',{name:'Sammelsessions',exact:true})).toBeVisible();
    await status.getByRole('button',{name:'Neue Session',exact:true}).click();
    const create=page.getByRole('dialog',{name:'Neue Sammelsession',exact:true});
    await create.getByLabel('Sessionname',{exact:true}).fill('iPad-Test');
    const posted=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/training/sessions'));
    await create.getByRole('button',{name:'Session erstellen',exact:true}).click();
    const request=await posted;expect(request.headers()['x-dartbrain-seat']).toMatch(/^[a-f0-9]{64}$/);
    await expect(create).toHaveCount(0);
    await expect(status.getByText(/^iPad-Test · Aufnahme /)).toBeVisible();
    await status.getByRole('button',{name:'Aufnahme pausieren',exact:true}).click();
    await expect(status.getByRole('button',{name:'Aufnahme fortsetzen',exact:true})).toBeVisible();
    await status.screenshot({path:info.outputPath('lan-collection-working.png')});
    await dartbrainServer.restart();
    await page.reload();
    await openCollectionTab(page);
    await expect(page.getByRole('dialog',{name:'Kameras',exact:true}).getByText(/^iPad-Test · Aufnahme /)).toBeVisible();
    expect((await page.request.get('/api/dartbrain/logging',{headers:{Origin:url.origin}})).status()).toBe(401);
  }finally{await context.close();}
});

test('bust preempts the double effect immediately and is not replayed on Weiter',async({page},info)=>{
  await page.addInitScript(()=>{
    localStorage.setItem('dartbrain.play.advance','off');
    const state=window as unknown as {playedEffects:number};state.playedEffects=0;
    const counted=new WeakSet<Element>();
    const selector='[data-testid="dart-effect-board"], [data-testid="dart-effect-overlay"]';
    new MutationObserver(records=>{
      for(const row of records)for(const node of row.addedNodes)if(node instanceof HTMLElement){
        const effects=node.matches(selector)?[node]:[...node.querySelectorAll(selector)];
        for(const effect of effects)if(!counted.has(effect)){counted.add(effect);state.playedEffects++;}
      }
    }).observe(document,{childList:true,subtree:true});
  });
  await page.route('**/api/dartbrain/giphy/*',route=>{
    const id=new URL(route.request().url()).pathname.split('/').pop();
    return route.fulfill({json:{title:id,credit:'Fixture',url:'https://media4.giphy.com/media/'+id+'/giphy.gif'}});
  });
  await page.route('https://media4.giphy.com/**',route=>route.fulfill({contentType:'image/gif',headers:{'Access-Control-Allow-Origin':'*'},body:gif}));
  const current=await page.request.get('/api/dartbrain/effects');
  const saved=await page.request.put('/api/dartbrain/effects',{headers:{Authorization:'Bearer '+operatorKey,'If-Match':current.headers().etag},data:{giphyApiKey:'',rules:[
    {id:'double',match:{kind:'ring',value:'D'},sound:null,visual:{kind:'giphy',ids:['DoubleA','DoubleB']}},
    {id:'bust',match:{kind:'game',value:'bust'},sound:null,visual:{kind:'giphy',ids:['BustA','BustB']}},
  ]}});expect(saved.ok()).toBe(true);
  await setupLocalMatch(page,['Ben'],501);
  for(let visit=0;visit<2;visit++){await clickT20(page);await clickT20(page);await clickT20(page);await submitVisit(page);}
  await clickT20(page);await clickT19(page);await clickD20(page);
  const effect=page.locator('[data-testid="dart-effect-board"], [data-testid="dart-effect-overlay"]');
  await expect(effect).toBeVisible();await expect(effect.locator('img').first()).toHaveAttribute('data-source',/Bust[AB]/);
  await page.screenshot({path:info.outputPath('immediate-bust-priority.png')});
  await expect(effect).toHaveCount(0,{timeout:10000});
  expect(await page.evaluate(()=>(window as unknown as {playedEffects:number}).playedEffects)).toBe(1);
  await page.getByRole('button',{name:'Weiter',exact:true}).click();
  await page.waitForTimeout(1000);
  expect(await page.evaluate(()=>(window as unknown as {playedEffects:number}).playedEffects)).toBe(1);
});
