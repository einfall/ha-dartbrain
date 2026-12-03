import {openCollectionTab} from './collectionHelpers';
import {expect,type Page} from '@playwright/test';
import {operatorKey,test} from './dartbrain-fixtures';
import {setupLocalMatch} from './appHelpers';

async function training(page:Page){return openCollectionTab(page);}

async function create(page:Page,name:string){
 await page.getByRole('button',{name:'Neue Session',exact:true}).click();
 const modal=page.getByRole('dialog',{name:'Neue Sammelsession'});
 await modal.getByLabel('Sessionname',{exact:true}).fill(name);
 await modal.getByRole('button',{name:'Session erstellen',exact:true}).click();
 await expect(modal).toBeHidden();
}
async function status(page:Page){const reply=await page.request.get('/api/dartbrain/training/status',{headers:{Authorization:'Bearer '+operatorKey}});expect(reply.ok()).toBe(true);return reply.json();}

test('session controls persist pause and targets, share the header state and delete only after Yes',async({page,dartbrainServer})=>{
 await page.setExtraHTTPHeaders({Authorization:'Bearer '+operatorKey});
 await setupLocalMatch(page,['Ben'],301);
 let settings=await training(page);
 await settings.getByRole('button',{name:'Neue Session',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Neue Sammelsession',exact:true})).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(page.getByRole('dialog',{name:'Neue Sammelsession',exact:true})).toHaveCount(0);
 await expect(settings).toBeVisible();
 await expect(settings.getByRole('tab',{name:'Bildsammlung & Modelltraining',exact:true})).toHaveAttribute('aria-selected','true');
 await create(page,'Meine Scheibe – Winter');
 await expect(settings.getByRole('switch',{name:'Trainingsbilder lokal speichern'})).toBeChecked();
 const first=(await status(page)).activeSessionId;
 await settings.getByRole('button',{name:'Aufnahme pausieren',exact:true}).click();
 await expect(settings.getByRole('switch',{name:'Trainingsbilder lokal speichern'})).not.toBeChecked();
 await page.keyboard.press('Escape');
 await openCollectionTab(page);
 const state=page.getByRole('dialog',{name:'Kameras',exact:true});
 await expect(state.getByText('Meine Scheibe – Winter · Aufnahme pausiert',{exact:true})).toBeVisible();
 await state.getByRole('button',{name:'Aufnahme fortsetzen',exact:true}).click();
 const resume=page.getByRole('dialog',{name:'Aufnahme fortsetzen',exact:true});
 await resume.getByLabel('Bildziel',{exact:true}).click();
 await page.getByRole('option',{name:'Weitere Bilder sammeln',exact:true}).click();
 await resume.getByLabel('Weitere Bilder',{exact:true}).fill('50');
 await resume.getByRole('button',{name:'Aufnahme fortsetzen',exact:true}).click();
 await expect(state.getByText(/0 von 50 weiteren Kamerabildern/)).toBeVisible();
 await state.getByRole('button',{name:'Aufnahme pausieren',exact:true}).click();
 await page.keyboard.press('Escape');
 await dartbrainServer.restart();await page.reload();
 await expect(page.locator('.top-bar').getByRole('button',{name:/Bildsammlung/})).toHaveCount(0);
 expect((await status(page)).sessions[0]).toMatchObject({id:first,state:'paused',goal:{remaining:50}});
 settings=await training(page);await create(page,'Zweite Sammlung');
 expect((await status(page)).sessions).toHaveLength(2);
 await settings.getByRole('button',{name:'Session löschen',exact:true}).click();
 const deletion=page.getByRole('dialog',{name:/Session ‚Zweite Sammlung‘ mit 0 Bildern löschen/});
 await deletion.getByRole('button',{name:'Nein',exact:true}).click();
 expect((await status(page)).sessions.find((s:{name:string})=>s.name==='Zweite Sammlung').state).toBe('recording');
 await settings.getByRole('button',{name:'Session löschen',exact:true}).click();
 await deletion.getByRole('button',{name:'Ja, löschen',exact:true}).click();await expect(deletion).toBeHidden();
 expect((await status(page)).sessions.map((s:{id:string})=>s.id)).toEqual([first]);
 await page.setViewportSize({width:820,height:1180});
 await settings.getByRole('heading',{name:'Sammelsessions',exact:true}).scrollIntoViewIfNeeded();
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(820);
 await page.screenshot({path:'/data/dartbrain-training-artifacts/collection-ipad.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
 await page.screenshot({path:'/data/dartbrain-training-artifacts/collection-phone.png',fullPage:true});
});
