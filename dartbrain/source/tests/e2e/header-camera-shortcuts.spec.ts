import {expect} from '@playwright/test';
import {test} from './dartbrain-fixtures';
import {openCameraMenu} from './cameraMenuHelpers';

test('removes camera and collection shortcuts on Home and setup while Settings opens the menu without starting a camera',async({page},info)=>{
 await page.setViewportSize({width:393,height:852});
 await page.addInitScript(()=>{
  (window as unknown as {cameraRequests:number}).cameraRequests=0;
  if(navigator.mediaDevices)Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:()=>{
   (window as unknown as {cameraRequests:number}).cameraRequests++;
   return Promise.reject(new Error('No physical camera in this test'));
  }});
 });
 await page.goto('/');
 const header=page.locator('.top-bar');
 const check=async()=>{
  await expect(header.getByRole('button',{name:'Kameras',exact:true})).toHaveCount(0);
  await expect(header.getByRole('button',{name:/Bildsammlung/})).toHaveCount(0);
  await expect(header.getByTestId('fullscreen')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(393);
 };
 await check();
 let menu=await openCameraMenu(page);
 await expect(menu.getByRole('tab',{name:'Bildsammlung & Modelltraining',exact:true})).toBeVisible();
 await menu.getByRole('button',{name:'Kameras schließen',exact:true}).click();
 await page.getByRole('button',{name:'Spielen',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Spielen',exact:true})).toBeVisible();await check();
 await page.screenshot({path:info.outputPath('setup-header-no-shortcuts.png')});
 menu=await openCameraMenu(page);
 await menu.getByRole('tab',{name:'Bildsammlung & Modelltraining',exact:true}).click();
 await expect(menu.getByRole('heading',{name:'Sammelsessions',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>(window as unknown as {cameraRequests:number}).cameraRequests)).toBe(0);
 await page.keyboard.press('Escape');await expect(menu).toHaveCount(0);
});
