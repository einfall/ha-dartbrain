import {expect, type Page} from '@playwright/test';

/** No header camera shortcut: Home/setup open the same menu through Settings. */
export async function openCameraMenu(page: Page) {
  const boardCamera=page.getByRole('button',{name:'Kameras',exact:true});
  if(await boardCamera.isVisible())await boardCamera.click();
  else {
    const toolbar=page.getByRole('button',{name:'Settings',exact:true});
    if(await toolbar.isVisible())await toolbar.click();
    else await page.getByRole('button',{name:'Einstellungen',exact:true}).click();
    const settings=page.getByRole('dialog',{name:'Einstellungen',exact:true});
    await settings.getByRole('tab',{name:'Kamera',exact:true}).click();
    await settings.getByRole('button',{name:'Kameramenü öffnen',exact:true}).click();
  }
  const menu=page.getByRole('dialog',{name:'Kameras',exact:true});
  await expect(menu).toBeVisible();return menu;
}
