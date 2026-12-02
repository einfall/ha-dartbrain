import {expect} from '@playwright/test';
import {test} from './dartbrain-fixtures';
test('keeps iPad Firefox in the game instead of calling native video fullscreen',async({page},info)=>{
 await page.addInitScript(()=>{
  Object.defineProperty(navigator,'platform',{get:()=> 'MacIntel'});
  Object.defineProperty(navigator,'maxTouchPoints',{get:()=>5});
  Element.prototype.requestFullscreen=()=>{throw new Error('Native fullscreen must not be used on this iPad');};
 });
 await page.goto('/');await page.getByRole('button',{name:'Spielen',exact:true}).click();
 const toggle=page.getByTestId('fullscreen');await toggle.click();
 await expect(toggle).toHaveAttribute('aria-label','Leave full screen');
 await expect(page.locator('html')).toHaveAttribute('data-dartbrain-fullscreen','inline');
 await expect(page.getByRole('heading',{name:'Spielen',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.fullscreenElement)).toBeNull();
 await page.screenshot({path:info.outputPath('ipad-inline-fullscreen.png')});
 await page.keyboard.press('Escape');
 await expect(page.locator('html')).not.toHaveAttribute('data-dartbrain-fullscreen','inline');
 await expect(toggle).toHaveAttribute('aria-label','Full screen');
});
test('falls back to the full-window app if the desktop browser refuses fullscreen',async({page})=>{
 await page.addInitScript(()=>{Element.prototype.requestFullscreen=()=>Promise.reject(new Error('Refused'));});
 await page.goto('/');await page.getByRole('button',{name:'Spielen',exact:true}).click();await page.getByTestId('fullscreen').click();
 await expect(page.locator('html')).toHaveAttribute('data-dartbrain-fullscreen','inline');
 await expect(page.getByRole('heading',{name:'Spielen',exact:true})).toBeVisible();
 await page.getByTestId('fullscreen').click();
 await expect(page.locator('html')).not.toHaveAttribute('data-dartbrain-fullscreen','inline');
});
