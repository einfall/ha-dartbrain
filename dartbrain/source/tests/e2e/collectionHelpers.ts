import {openCameraMenu} from './cameraMenuHelpers';
import {expect, type Page} from '@playwright/test';

/** Collection actions live beside the device tabs, including during a match. */
export async function openCollectionTab(page: Page) {
  await openCameraMenu(page);
  const menu=page.getByRole('dialog', {name:'Kameras', exact:true});
  await menu.getByRole('tab', {name:'Bildsammlung & Modelltraining', exact:true}).click();
  await expect(menu.getByRole('heading', {name:'Sammelsessions', exact:true})).toBeVisible();
  return menu;
}
