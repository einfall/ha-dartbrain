import { expect, test as base, type Page } from '@playwright/test';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupLocalMatch } from './appHelpers';

const root=fileURLToPath(new URL('../..',import.meta.url));
const test=base.extend<{ productionUrl:string }>({
  productionUrl:async({},use)=>{
    const reservation=createServer().listen(0,'127.0.0.1');await once(reservation,'listening');
    const port=(reservation.address() as AddressInfo).port;await new Promise<void>(resolve=>reservation.close(()=>resolve()));
    const directory=await mkdtemp(join(tmpdir(),'dartbrain-client-build-')),config=join(directory,'config.json');
    await writeFile(config,JSON.stringify({server:{http:{enabled:true,port},https:{enabled:false}},media:{enabled:false}}));
    const server=spawn(process.execPath,['--import','tsx/esm','src/server/index.ts'],{cwd:root,env:{...process.env,NODE_ENV:'test',DEV_CLIENT:'0',QUIET:'1',CLIENT_DIR:join(root,'dist/client'),DARTBRAIN_CONFIG:config,DARTBRAIN_DATA_DIR:directory},stdio:['ignore','pipe','pipe']});
    let output='';const collect=(data:Buffer)=>{output=(output+data).slice(-2000);};server.stdout.on('data',collect);server.stderr.on('data',collect);
    try{await expect.poll(()=>output,{timeout:20000}).toContain('DartBrain server listening on:');await use('http://127.0.0.1:'+port);}
    finally{if(server.exitCode===null){const exited=once(server,'exit');server.kill();await exited;}await rm(directory,{recursive:true,force:true});}
  },
  baseURL:async({productionUrl},use)=>use(productionUrl),
});
test.beforeAll(async()=>{await promisify(execFile)(process.execPath,['node_modules/vite/bin/vite.js','build','--manifest'],{cwd:root});});

function requests(page:Page){const paths:string[]=[];page.on('request',request=>{const path=new URL(request.url()).pathname;if(path.endsWith('.js'))paths.push(path);});return paths;}
const chunk=(paths:string[],name:string)=>paths.some(path=>new RegExp('/'+name+'-[^/]+\\.js$').test(path));

test('production loads the selected application and editors only when opened',async({page,browser,baseURL},info)=>{
  const paths=requests(page);await page.goto('/');await expect(page.getByRole('button',{name:'Spielen',exact:true})).toBeVisible();
  const initialFrontend=[...paths];
  expect(chunk(paths,'App')).toBe(true);expect(chunk(paths,'ScorerApp')).toBe(false);expect(chunk(paths,'DartBrainSettingsContent')).toBe(false);
  await setupLocalMatch(page,['Lazy boundary'],301);
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const settings=page.getByTestId('dartbrain-settings-page');await expect(settings).toBeVisible();
  expect(chunk(paths,'DartBrainSettingsContent')).toBe(true);
  for(const name of ['TrainingEditor','EffectsEditor','BackupEditor','SessionLogEditor'])expect(chunk(paths,name)).toBe(false);
  await settings.getByRole('tab',{name:'Training',exact:true}).click();await expect(settings.getByRole('heading',{name:'Sammelsessions',exact:true})).toBeVisible();
  expect(chunk(paths,'TrainingEditor')).toBe(true);expect(chunk(paths,'EffectsEditor')).toBe(false);
  const context=await browser.newContext({baseURL});const scorer=await context.newPage();const scorerPaths=requests(scorer);
  try{await scorer.goto('/scorer');await expect(scorer.getByRole('heading',{name:'Scoring device',exact:true})).toBeVisible();await expect.poll(()=>chunk(scorerPaths,'ScorerApp')).toBe(true);expect(chunk(scorerPaths,'App')).toBe(false);expect(chunk(scorerPaths,'DartBrainSettingsContent')).toBe(false);}
  finally{await context.close();}
  const describeRequests=async(requests:string[])=>{
    const modules=await Promise.all([...new Set(requests)].map(async path=>{const body=await readFile(join(root,'dist/client',path));return {path,bytes:body.length,gzipBytes:gzipSync(body).length};}));
    return {modules,bytes:modules.reduce((sum,module)=>sum+module.bytes,0),gzipBytes:modules.reduce((sum,module)=>sum+module.gzipBytes,0)};
  };
  const measurements={initialFrontend:await describeRequests(initialFrontend),frontendWithTraining:await describeRequests(paths),scorer:await describeRequests(scorerPaths)};
  const artifact=info.outputPath('production-module-requests.json');await writeFile(artifact,JSON.stringify(measurements,null,2));
  await info.attach('production-module-requests',{path:artifact,contentType:'application/json'});
});

test('an editor that first fails offline can retry without losing the running match',async({page})=>{
  await setupLocalMatch(page,['Offline boundary'],301);const match=page.url();
  await page.getByRole('button',{name:'Settings',exact:true}).click();const settings=page.getByTestId('dartbrain-settings-page');await expect(settings).toBeVisible();
  let fail=true;await page.route('**/assets/BackupEditor-*.js',route=>fail?route.abort('internetdisconnected'):route.continue());
  await settings.getByRole('tab',{name:'Sicherung',exact:true}).click();await expect(settings.getByRole('button',{name:'Erneut laden',exact:true})).toBeVisible();
  fail=false;await settings.getByRole('button',{name:'Erneut laden',exact:true}).click();
  await expect(settings.getByRole('button',{name:'Erneut laden',exact:true})).toHaveCount(0);await expect(settings.getByText('Dieser Bereich konnte nicht geladen werden.',{exact:false})).toHaveCount(0);
  await settings.getByRole('button',{name:'Zurück',exact:true}).click();
  await expect(page).toHaveURL(match);
});

test('hidden UI polling pauses, resumes immediately, and a changed seat restarts denied reads',async({page})=>{
  let collection=0,discovery=0,denied=true;
  await page.route('**/api/dartbrain/training/status',route=>{collection++;return denied?route.fulfill({status:403,json:{error:'No collection access'}}):route.continue();});
  await page.route('**/api/dartbrain/watchable-matches*',route=>{discovery++;return route.continue();});
  await page.goto('/');await expect(page.getByRole('button',{name:'Spielen',exact:true})).toBeVisible();
  // Collection polling is lazy: Home should not load training until that editor is opened.
  expect(collection).toBe(0);
  await page.getByRole('button',{name:'Einstellungen',exact:true}).click();
  await page.getByTestId('dartbrain-settings-page').getByRole('tab',{name:'Training',exact:true}).click();
  await expect.poll(()=>collection).toBeGreaterThan(0);await expect.poll(()=>discovery).toBeGreaterThan(0);
  await page.waitForTimeout(300);const forbiddenCount=collection;await page.waitForTimeout(3200);expect(collection).toBe(forbiddenCount);
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForTimeout(200);const hiddenCounts=[collection,discovery];await page.waitForTimeout(3200);expect([collection,discovery]).toEqual(hiddenCounts);
  denied=false;await page.evaluate(()=>{Object.defineProperty(document,'hidden',{value:false,configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
  await expect.poll(()=>collection,{timeout:1000}).toBeGreaterThan(hiddenCounts[0]);await expect.poll(()=>discovery,{timeout:1000}).toBeGreaterThan(hiddenCounts[1]);
  denied=true;await page.evaluate(()=>window.dispatchEvent(new Event('dartbrain-access-changed')));await page.waitForTimeout(300);const blocked=collection;
  await page.waitForTimeout(2200);expect(collection).toBe(blocked);
  denied=false;await page.evaluate(()=>window.dispatchEvent(new Event('dartbrain-access-changed')));await expect.poll(()=>collection,{timeout:1000}).toBeGreaterThan(blocked);
});

test('a recent ordered command is sent only after the reconnect restores its seat',async({page})=>{
  await page.addInitScript(()=>{
    const state=window as unknown as {__queueSockets:WebSocket[];__blockQueueSockets:boolean};state.__queueSockets=[];state.__blockQueueSockets=false;
    const Original=window.WebSocket;window.WebSocket=class extends Original{
      constructor(url:string|URL,protocols?:string|string[]){super(url,protocols);state.__queueSockets.push(this);if(state.__blockQueueSockets)this.close();}
    };
  });
  await page.request.post('/api/dartbrain/profiles',{data:{name:'Queued profile',avatarId:null}});
  await page.goto('/');await page.getByRole('button',{name:'Spielen',exact:true}).click();
  const profile=page.getByRole('group',{name:'Spieler auswählen'}).getByRole('button',{name:'Queued profile',exact:true});await profile.click();await expect(profile).toHaveAttribute('aria-pressed','true');
  await expect.poll(()=>page.evaluate(()=>sessionStorage.getItem('dartbrain_reconnect'))).not.toBeNull();
  await page.evaluate(()=>{const state=window as unknown as {__queueSockets:WebSocket[];__blockQueueSockets:boolean};state.__blockQueueSockets=true;state.__queueSockets.at(-1)?.close();});
  await expect(page.getByRole('status',{name:'Connected',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:/^(?:Spiel erstellen|Start Match)$/}).click();expect(page.url()).not.toContain('/match/');
  await page.evaluate(()=>{(window as unknown as {__blockQueueSockets:boolean}).__blockQueueSockets=false;});
  await page.waitForURL('**/match/**',{timeout:15000});await expect(page.getByTestId('dartboard')).toHaveAttribute('data-can-throw','true');
});
