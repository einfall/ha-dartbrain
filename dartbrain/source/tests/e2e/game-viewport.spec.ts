import {expect} from '@playwright/test';
import {test} from './dartbrain-fixtures';
import {clickT20,setupLocalMatch} from './appHelpers';

test('fits the available game width and keeps every card reachable in portrait and landscape',async({page},info)=>{
 await setupLocalMatch(page,['Ben'],301);
 for(const size of [{width:320,height:680},{width:393,height:852},{width:768,height:1024},{width:820,height:1180},{width:1024,height:1366},{width:1180,height:820}]){
  await page.setViewportSize(size);
  await page.evaluate(()=>window.scrollTo(0,0));
  await expect(page.getByTestId('dartboard')).toBeVisible();
  await page.waitForTimeout(300);
  const metrics=await page.evaluate(()=>({
    viewport:{width:innerWidth,height:innerHeight},docWidth:document.documentElement.scrollWidth,docHeight:document.documentElement.scrollHeight,
    boxes:[...document.querySelectorAll<HTMLElement>('[data-grid-item="board"],[data-grid-item="visit"],[data-grid-item="scores"]')].map(e=>{const r=e.getBoundingClientRect();return{id:e.dataset.gridItem,x:r.x,y:r.y,w:r.width,h:r.height};}),
    board:getComputedStyle(document.querySelector('.frontend-board-area')!).width,
    reserve:document.querySelector<HTMLElement>('.frontend-grid-host')?.style.getPropertyValue('--match-portrait-reserved-height'),
  }));
  expect(metrics.docWidth).toBeLessThanOrEqual(size.width+1);
  if(size.width>=768&&size.height>size.width)expect(Math.max(...metrics.boxes.map(b=>b.y+b.h))).toBeLessThanOrEqual(size.height);
  if(size.width<600){
   for(const id of ['visit','scores']){
    const card=page.locator(`[data-grid-item="${id}"]`);
    await card.scrollIntoViewIfNeeded();
    await expect(card).toBeInViewport({ratio:1});
   }
   await page.evaluate(()=>window.scrollTo(0,0));
  }
  await page.screenshot({path:info.outputPath(`viewport-${size.width}.png`),fullPage:true});
 }
});

test('fits the empty-board action below the board without pushing tablet controls off screen',async({page},info)=>{
 await page.routeWebSocket('**/ws',socket=>{
  const server=socket.connectToServer();
  server.onMessage(raw=>{
   const msg=JSON.parse(String(raw));
   if(msg.type==='match_state'||msg.type==='match_started'){
    const player=msg.match.players[msg.match.currentPlayerIndex];
    msg.match.cameraBoardsAwaitingClear=[player.boardId??player.id];
   }
   socket.send(JSON.stringify(msg));
  });
 });
 await page.setViewportSize({width:768,height:1024});
 await setupLocalMatch(page,['Ben'],301);
 await expect(page.getByRole('button',{name:'Board ist leer',exact:true})).toBeVisible();
 await expect.poll(async()=>{const r=await page.locator('[data-grid-item="visit"]').boundingBox();return r!.y+r!.height;}).toBeLessThanOrEqual(1024);
 await page.screenshot({path:info.outputPath('awaiting-clear.png'),fullPage:true});
});

test('offers camera misses without resizing the board or dart cards', async ({ page }) => {
  let sendMatch: ((confirmMisses: boolean) => void) | undefined;
  await page.routeWebSocket('**/ws', socket => {
    const server = socket.connectToServer();
    server.onMessage(raw => {
      const message = JSON.parse(String(raw));
      if (message.type === 'match_state' && message.match.currentVisit?.darts.length === 1) {
        sendMatch = confirmMisses => socket.send(JSON.stringify({
          ...message, match: { ...message.match, currentVisit: {
            ...message.match.currentVisit, confirmCameraMisses: confirmMisses || undefined,
          } },
        }));
      }
      socket.send(raw);
    });
  });
  await page.setViewportSize({ width: 768, height: 1024 });
  await setupLocalMatch(page, ['Ben'], 301);
  await clickT20(page);
  const prompt = page.getByRole('button', { name: 'Fehlwürfe prüfen', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Fehlwürfe prüfen' });
  const measure = () => page.locator(
    '.frontend-board-area, [data-grid-item="visit"], [data-visit-slots], [data-testid="visit-footer"], [data-testid="visit-evidence-space"]',
  ).evaluateAll(elements => elements.map(element => {
    const { width, height } = element.getBoundingClientRect();
    return [width, height];
  }));
  await expect(page.getByTestId('visit-total')).toHaveText('60');
  await expect.poll(() => Boolean(sendMatch)).toBe(true);
  const before = await measure();
  sendMatch!(true);
  await expect(prompt).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect.poll(measure).toEqual(before);
  await prompt.click();
  await expect(dialog).toContainText('Sind die übrigen Würfe Fehlwürfe?');
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('visit-total')).toHaveText('60');
  await expect.poll(measure).toEqual(before);
  await prompt.click();
  await dialog.getByRole('button', { name: 'Mit Fehlwürfen abschließen' }).click();
  await expect(page.getByTestId('visit-total')).toHaveText('0');
});


test('keeps game cards reachable when the saved app zoom changes the layout pixel scale',async({page},info)=>{
 await page.setViewportSize({width:768,height:1024});
 await setupLocalMatch(page,['Ben'],301);
 for(const zoom of [75,125]){
  await page.evaluate(value=>{
   document.documentElement.style.setProperty('--dartbrain-frontend-zoom',`${value}%`);
   document.documentElement.style.setProperty('--dartbrain-frontend-zoom-factor',String(value/100));
  },zoom);
  await page.waitForTimeout(300);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(769);
  // CSS zoom must not create an extra empty fraction of a viewport below otherwise fitting cards.
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollHeight)).toBeLessThanOrEqual(1025);
  await expect.poll(async()=>{const shell=await page.locator('.app-main').boundingBox();return shell!.height;}).toBeGreaterThanOrEqual(1023);
  for(const id of ['board','visit','scores']){
   const card=page.locator(`[data-grid-item="${id}"]`);
   await card.scrollIntoViewIfNeeded();
   await expect(card).toBeInViewport({ratio:1});
  }
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:info.outputPath(`zoom-${zoom}.png`),fullPage:true});
 }
});

test('expanded game view fills the window and scrolls the lower cards on a phone',async({page},info)=>{
 await page.setViewportSize({width:393,height:852});
 await page.addInitScript(()=>{
  Object.defineProperty(Element.prototype,'requestFullscreen',{value:undefined,configurable:true});
  Object.defineProperty(Element.prototype,'webkitRequestFullscreen',{value:undefined,configurable:true});
 });
 await setupLocalMatch(page,['Ben'],301);
 await page.getByTestId('fullscreen').click();
 const help=page.getByRole('dialog',{name:'Ohne Safari-Adressleiste'});
 await help.getByRole('button',{name:'Spielansicht verwenden'}).click();
 await expect(help).not.toBeVisible();
 await expect(page.getByTestId('fullscreen')).toHaveAttribute('data-fullscreen-mode','inline');
 const root=await page.locator('#root').boundingBox();
 expect(root!.x).toBe(0);expect(root!.y).toBe(0);expect(root!.width).toBe(393);expect(root!.height).toBe(852);
 for(const id of ['visit','scores']){
  const card=page.locator(`[data-grid-item="${id}"]`);
  await card.scrollIntoViewIfNeeded();
  await expect(card).toBeInViewport({ratio:1});
 }
 await expect.poll(()=>page.locator('#root').evaluate(element=>element.scrollTop)).toBeGreaterThan(0);
 await page.screenshot({path:info.outputPath('expanded-scroll.png')});
});
