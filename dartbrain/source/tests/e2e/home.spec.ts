// Home navigation, public admission boundaries, profile selection, and durable room reloads.
import { test, expect, type Page } from '@playwright/test';
import { clickT20, submitVisit, setupLocalMatch } from './appHelpers';
import { createOnlineLobby } from './onlineLobbyHelpers';

async function openLocalSetup(page: Page, names: string[] = []) {
  const profiles = await page.request.get('/api/dartbrain/profiles').then(response => response.json()) as {name:string}[];
  for (const name of names) if (!profiles.some(profile => profile.name === name)) {
    const response = await page.request.post('/api/dartbrain/profiles', {data:{name,avatarId:null}});
    expect(response.ok() || response.status() === 409).toBe(true);
  }
  await page.goto('/');
  await page.getByRole('button', {name:'Spielen',exact:true}).click();
  await expect(page.getByRole('group',{name:'Spieler auswählen'})).toBeVisible();
}

test.describe('Home screen', () => {
  test('shows the current local-play navigation and the guide', async ({ page }) => {
    await page.goto('/');
    const menu=page.getByRole('navigation',{name:'Hauptmenü'});
    for (const name of ['Spielen','Spielerprofile','Statistiken','Gerät verbinden','Einstellungen','Anleitung']) {
      await expect(menu.getByRole('button',{name,exact:true})).toBeVisible();
    }
    await expect(page.getByRole('region',{name:'Systemstatus'})).toBeVisible();
    await expect(page.getByRole('region',{name:'Letzte Begegnung'})).toBeVisible();
    await expect(page.locator('.top-bar').getByRole('button',{name:'Kameras',exact:true})).toHaveCount(0);
  });

  test('a fresh browser can pair a camera directly from Home', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button',{name:'Gerät verbinden',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Gerät verbinden',exact:true});
    await expect(dialog.getByRole('img',{name:'Pairing code, as a QR code'})).toBeVisible();
    await expect(dialog.getByText(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/)).toBeVisible();
    await expect(dialog.getByRole('button',{name:'Schließen',exact:true})).toBeVisible();
  });

  test('a browser with a saved camera keeps the same clear Home navigation', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('dartbrain_devices',JSON.stringify([
      {deviceId:'seeded-device',tokenHash:'seeded-hash',name:'Camera 1',pairedAt:Date.now()},
    ])));
    await page.goto('/');
    await expect(page.getByRole('navigation',{name:'Hauptmenü'}).getByRole('button').first()).toHaveAccessibleName('Spielen');
    await expect(page.getByRole('button',{name:'Gerät verbinden',exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Pair a Scoring Device',exact:true})).toHaveCount(0);
  });

  test('offers the separate camera page inside the pairing dialog', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button',{name:'Gerät verbinden',exact:true}).click();
    const address=page.getByRole('dialog',{name:'Gerät verbinden',exact:true}).getByRole('button',{name:/\/scorer$/});
    await expect(address).toHaveText(new URL('/scorer',page.url()).href);
  });

  test('uses the DartBrain title and migrates saved appearance from an earlier installation', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('dartcounter_frontend_color_scheme_v1','light'));
    await page.goto('/');
    await expect(page).toHaveTitle('DartBrain');
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme','light');
    expect(await page.evaluate(() => localStorage.getItem('dartbrain_frontend_color_scheme_v1'))).toBe('light');
  });

  test('Home settings open and return without creating a game', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button',{name:'Einstellungen',exact:true}).click();
    const settings=page.getByTestId('dartbrain-settings-page');
    await expect(page).toHaveURL(/\/settings$/);
    await expect(settings.getByRole('tab',{name:'Kamera',exact:true})).toBeVisible();
    await page.reload();
    await expect(settings.getByRole('heading',{name:'Einstellungen',exact:true})).toBeVisible();
    await settings.getByRole('button', { name: 'Zurück', exact: true }).click();
    await expect(settings).toBeHidden();
    await expect(page.getByRole('button',{name:'Spielen',exact:true})).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem('dartbrain_reconnect'))).toBeNull();
    await page.goto('/settings');
    await settings.getByRole('button', { name: 'Zurück', exact: true }).click();
    await expect(page.getByRole('button',{name:'Spielen',exact:true})).toBeVisible();
  });

  for (const path of ['/lobby/join/DOESNOTEXIST','/lobby/nonexistent-id','/match/nonexistent-id']) {
    test('an unknown room link returns Home: '+path, async ({ page }) => {
      await page.goto(path);
      await page.waitForURL('/',{timeout:10000});
      await expect(page.getByRole('button',{name:'Spielen',exact:true})).toBeVisible();
    });
  }

  test('joining a full lobby redirects to home', async ({ browser }) => {
    // A lobby fills at players, not at users: the host holds the whole roster here, and the door is
    // shut on the strength of that alone. No shipped mode caps itself any more, so five is the
    // deployment's number and the only one there is.
    //
    // The user cap — a lobby refusing somebody who could never take a place — is the other half of
    // the same rule, and is asserted directly in tests/unit/nplayers.test.ts rather than by opening
    // five browsers here.
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    await createOnlineLobby(page1);
    await page1.getByRole('textbox', { name: 'New player', exact: true }).fill('Alice');
    await page1.click('button:has-text("Add")');

    // Read before filling: a full lobby has nothing left to sell, so the code comes off the screen.
    const code = await page1.locator('code').textContent();
    expect(code).toBeTruthy();

    for (const name of ['Bob', 'Carol', 'Dave', 'Eve']) {
      await page1.getByRole('textbox', { name: 'New player', exact: true }).fill(name);
      await page1.click('button:has-text("Add")');
      await expect(page1.getByText(name, { exact: true })).toBeVisible();
    }
    await expect(page1.getByText('Full — 5 max', { exact: true })).toBeVisible();

    // A joiner arriving at a full lobby is turned round rather than parked in it.
    await page2.goto(`/lobby/join/${code!.trim()}`);
    await page2.waitForURL('/', { timeout: 10000 });
    await expect(page2.getByRole('button', { name: 'Spielen', exact: true })).toBeVisible();

    await ctx1.close();
    await ctx2.close();
  });

  test('online lobby: each user holds exactly their own player', async ({ browser }) => {
    // Whose player is whose used to be read off `players[].sessionId`, which is no longer on the
    // wire — the answer is `yourPlayerIds` now, and this is the screen that shows it.
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    await createOnlineLobby(page1);
    // Four from the host and one from the joiner fills the lobby at five, which is what makes the
    // "no second one to add" half of this test observable at all.
    for (const name of ['Alice', 'Carol', 'Dave', 'Eve']) {
      await page1.getByRole('textbox', { name: 'New player', exact: true }).fill(name);
      await page1.click('button:has-text("Add")');
    }

    const code = await page1.locator('code').textContent();
    await page2.goto(`/lobby/join/${code!.trim()}`);
    await page2.getByRole('textbox', { name: 'New player', exact: true }).fill('Bob');
    await page2.click('button:has-text("Add")');
    await expect(page2.getByText('Alice', { exact: true })).toBeVisible({ timeout: 10000 });

    // Their own to remove, everyone else's to kick — and nothing left to add on either screen.
    await expect(page1.locator('button[title="Remove player"]')).toHaveCount(4);
    await expect(page1.locator('button[title="Kick player"]')).toHaveCount(1);
    await expect(page2.locator('button[title="Remove player"]')).toHaveCount(1);
    await expect(page2.locator('button[title="Kick player"]')).toHaveCount(0);
    await expect(page1.getByRole('textbox', { name: 'New player', exact: true })).toHaveCount(0);
    await expect(page2.getByRole('textbox', { name: 'New player', exact: true })).toHaveCount(0);

    // And it really is their own: the host's ✕ takes one of theirs off, on both screens.
    await page1.locator('button[title="Remove player"]').first().click();
    await expect(page2.locator('text=5th')).toHaveCount(0, { timeout: 5000 });
    await expect(page2.locator('button[title="Remove player"]')).toHaveCount(1);
    await expect(page1.locator('button[title="Remove player"]')).toHaveCount(3);
    await expect(page1.getByRole('textbox', { name: 'New player', exact: true })).toBeVisible();

    await ctx1.close();
    await ctx2.close();
  });

  test('creator can reorder selected profiles',async({page})=>{
    await openLocalSetup(page,['Alice','Bob']);
    const profiles=page.getByRole('group',{name:'Spieler auswählen'});
    for(const name of ['Alice','Bob']){
      const tile=profiles.getByRole('button',{name,exact:true});
      await tile.click();await expect(tile).toHaveAttribute('aria-pressed','true');
    }
    await profiles.getByRole('button',{name:'Startposition von Alice ändern',exact:true}).click();
    const alice=page.getByRole('dialog',{name:'Startposition von Alice',exact:true});
    await expect(alice.getByRole('status')).toHaveText('1 von 2');
    await alice.getByRole('button',{name:'Nach hinten',exact:true}).click();
    await expect(alice.getByRole('status')).toHaveText('2 von 2');
    await alice.getByRole('button',{name:'Fertig',exact:true}).click();
    await profiles.getByRole('button',{name:'Startposition von Bob ändern',exact:true}).click();
    const bob=page.getByRole('dialog',{name:'Startposition von Bob',exact:true});
    await expect(bob.getByRole('status')).toHaveText('1 von 2');
    await bob.getByRole('button',{name:'Nach hinten',exact:true}).click();
    await expect(bob.getByRole('status')).toHaveText('2 von 2');
  });

  test('local profile selection survives page reload',async({page})=>{
    await openLocalSetup(page,['Alice']);
    const tile=page.getByRole('group',{name:'Spieler auswählen'}).getByRole('button',{name:'Alice',exact:true});
    await tile.click();await expect(tile).toHaveAttribute('aria-pressed','true');
    await expect.poll(()=>page.evaluate(()=>sessionStorage.getItem('dartbrain_reconnect'))).not.toBeNull();
    await page.reload();
    await expect(tile).toHaveAttribute('aria-pressed','true');
    await expect(page.getByRole('button',{name:'Spiel erstellen',exact:true})).toBeEnabled();
  });

  test('an empty local setup survives reload and can select a profile afterwards',async({page})=>{
    await openLocalSetup(page,['Alice']);
    await expect.poll(()=>page.evaluate(()=>sessionStorage.getItem('dartbrain_reconnect'))).not.toBeNull();
    await page.reload();
    const profiles=page.getByRole('group',{name:'Spieler auswählen'});
    await expect(profiles).toBeVisible();
    await expect(page.getByRole('button',{name:'Spiel erstellen',exact:true})).toBeDisabled();
    const tile=profiles.getByRole('button',{name:'Alice',exact:true});
    await tile.click();await expect(tile).toHaveAttribute('aria-pressed','true');
    await expect(page.getByRole('button',{name:'Spiel erstellen',exact:true})).toBeEnabled();
  });

  test('match survives page reload', async ({ page }) => {
    await setupLocalMatch(page, ['Alice', 'Bob'], 501);

    // Alice throws one visit
    await clickT20(page); await clickT20(page); await clickT20(page);
    await submitVisit(page);
    await expect(page.locator('[data-player="Alice"]').getByText('321', { exact: true })).toBeVisible();

    // Reload
    await page.reload();
    await page.waitForTimeout(3000);

    // Back in the match — still being played, with Alice's committed visit intact.
    await expect(page.getByTestId('dartboard')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('text=Match cancelled')).toHaveCount(0);
    await expect(page.locator('[data-player="Alice"]').getByText('321', { exact: true }))
      .toBeVisible({ timeout: 5000 });
  });
});
