import {expect, type Page} from '@playwright/test';

/** No header camera shortcut: Home/setup open the same menu through Settings. */
export async function openCameraMenu(page: Page) {
  const menu=page.getByRole('dialog',{name:'Kameras',exact:true});
  const boardCamera=page.getByRole('button',{name:'Kameras',exact:true});
  const toolbar=page.getByRole('button',{name:'Settings',exact:true});
  const homeSettings=page.getByRole('button',{name:'Einstellungen',exact:true});
  // Route navigation finishes before the lazy match page mounts. Wait for its actual entry point
  // instead of mistaking that short gap for Home and waiting forever for its settings button.
  await expect.poll(async()=> (await Promise.all([
    menu.isVisible(),boardCamera.isVisible(),toolbar.isVisible(),homeSettings.isVisible(),
  ])).some(Boolean)).toBe(true);
  if(await menu.isVisible())return menu;
  if(await boardCamera.isVisible())await boardCamera.click();
  else {
    if(await toolbar.isVisible())await toolbar.click();
    else await homeSettings.click();
    const settings=page.getByRole('dialog',{name:'Einstellungen',exact:true});
    await settings.getByRole('tab',{name:'Kamera',exact:true}).click();
    await settings.getByRole('button',{name:'Kameramenü öffnen',exact:true}).click();
  }
  await expect(menu).toBeVisible();return menu;
}

/** Device controls are now scoped to one named tab rather than all being visible at once. */
export async function openCameraDevice(page: Page,name:string) {
  const menu=await openCameraMenu(page);
  await menu.getByRole('tab',{name,exact:true}).click();
  await expect(menu.getByRole('group',{name:'Scoring device: '+name,exact:true})).toBeVisible();
  return menu;
}

export async function closeCameraMenu(page: Page) {
  const menu=page.getByRole('dialog',{name:'Kameras',exact:true});
  if(!await menu.isVisible())return;
  await menu.getByRole('button',{name:'Kameras schließen',exact:true}).click();
  await expect(menu).toBeHidden();
}
