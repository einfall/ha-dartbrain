import {expect} from '@playwright/test';
import {test} from './dartbrain-fixtures';
import {clickT20,setupLocalMatch} from './appHelpers';

test('keeps match header controls tall and evidence placeholders centered', async ({ page }, testInfo) => {
  const viewports = [
    { width: 820, height: 1180, pillHeight: 30 },
    { width: 1920, height: 1080, pillHeight: 34 },
  ];
  await page.setViewportSize(viewports[0]);
  await setupLocalMatch(page, ['Ben'], 301);

  const controls = ['Ansicht wählen', 'Kameras', 'Manuell werten'].map(name =>
    page.getByRole('button', { name, exact: true }));
  const scores = page.locator('[data-grid-item="scores"]');
  const scoreSort = scores.getByRole('radiogroup', { name: 'Scores sortieren' });
  const playerCount = scores.locator('.match-scores__player-count');
  const visit = page.locator('[data-grid-item="visit"]');
  const evidenceSlots = visit.getByTestId('visit-evidence-space');
  await expect(evidenceSlots).toHaveCount(3);

  for (const [gridItem, title] of [['board', 'Board'], ['scores', 'Scores'], ['visit', 'Darts']]) {
    const header = page.locator(`[data-grid-item="${gridItem}"] .frontend-grid-box__header`);
    const icon = header.locator('.match-header-icon');
    await expect(header.getByText(title, { exact: true })).toBeVisible();
    await expect(icon).toBeVisible();
    await expect(icon).toHaveAttribute('aria-hidden', 'true');
  }

  for (const { width, height, pillHeight } of viewports) {
    await page.setViewportSize({ width, height });
    for (const control of [...controls, scoreSort, playerCount]) {
      await expect(control).toBeInViewport({ ratio: 1 });
      await expect(control).toHaveCSS('height', `${pillHeight}px`);
    }

    await expect.poll(() => visit.evaluate(element => {
      const score = element.querySelector('[data-visit-slot]')!.getBoundingClientRect();
      const footer = element.querySelector('[data-testid="visit-footer"]')!.getBoundingClientRect();
      const tile = element.querySelector('[data-testid="dart-evidence"]')!.getBoundingClientRect();
      return Math.abs(tile.y + tile.height / 2 - (score.bottom + footer.y) / 2);
    }), { message: `evidence is centered between the score and footer at ${width}px` }).toBeLessThan(1);
    for (const slot of await evidenceSlots.all()) {
      const tile = slot.getByTestId('dart-evidence');
      const caption = tile.getByText('Kein Trefferbild', { exact: true });
      await expect(tile).toBeInViewport({ ratio: 1 });
      await expect(tile).toHaveCSS('border-top-style', 'solid');
      await expect(tile).toHaveCSS('border-top-width', '1px');
      const wordLines = await caption.evaluate(element => {
        const text = element.firstChild!;
        const start = text.textContent!.indexOf('Trefferbild');
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, start + 'Trefferbild'.length);
        return range.getClientRects().length;
      });
      expect(wordLines).toBe(1);
      const [slotBox, tileBox, captionBox] = await Promise.all([slot.boundingBox(), tile.boundingBox(), caption.boundingBox()]);
      expect(Math.abs(tileBox!.width - tileBox!.height)).toBeLessThan(1);
      expect(Math.abs(slotBox!.y + slotBox!.height / 2 - (tileBox!.y + tileBox!.height / 2))).toBeLessThan(1);
      expect(Math.abs(tileBox!.y + tileBox!.height / 2 - (captionBox!.y + captionBox!.height / 2))).toBeLessThan(1);
    }
    await expect(visit.getByRole('button', { name: 'Weiter', exact: true })).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath(`centered-evidence-${width}.png`) });
  }

  await page.setViewportSize({ width: 320, height: 680 });
  const scoreHeader = scores.locator('.frontend-grid-box__header');
  await scoreHeader.scrollIntoViewIfNeeded();
  const scoreTitle = scoreHeader.getByText('Scores', { exact: true });
  await expect.poll(() => scoreTitle.evaluate(element => element.scrollWidth - element.clientWidth))
    .toBeLessThanOrEqual(0);
  for (const control of [scoreSort, playerCount, scoreHeader.locator('.match-header-icon')]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  for (const control of [scoreSort, playerCount]) {
    await expect(control).toHaveCSS('height', '30px');
  }
  for (const label of ['Am Zug', 'Bestwert']) {
    const option = scoreSort.getByText(label, { exact: true });
    await expect(option).toBeInViewport({ ratio: 1 });
    expect(await option.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await scoreSort.getByText('Bestwert', { exact: true }).click();
  await expect(scoreSort.getByRole('radio', { name: 'Bestwert' })).toBeChecked();
  await scoreSort.getByText('Am Zug', { exact: true }).click();
  await expect(scoreSort.getByRole('radio', { name: 'Am Zug' })).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await scoreHeader.screenshot({ path: testInfo.outputPath('score-header-320.png') });
});

test('makes the board, score and visit controls readable on wide desktops', async ({ page }, testInfo) => {
  let offerMissReview: (() => void) | undefined;
  await page.routeWebSocket('**/ws', socket => {
    const server = socket.connectToServer();
    server.onMessage(raw => {
      const message = JSON.parse(String(raw));
      if (message.type === 'match_state' && message.match.currentVisit?.darts.length === 1) {
        offerMissReview = () => socket.send(JSON.stringify({ ...message, match: { ...message.match, currentVisit: {
          ...message.match.currentVisit, confirmCameraMisses: true,
        } } }));
      }
      socket.send(raw);
    });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await setupLocalMatch(page, ['Ben'], 301);
  const score = page.locator('[data-player="Ben"]').getByText('301', { exact: true });
  const visit = page.locator('[data-grid-item="visit"]');
  const board = page.locator('[data-grid-item="board"]');
  const next = visit.getByRole('button', { name: 'Weiter', exact: true });

  for (const viewport of [{ width: 1440, height: 900 }, { width: 1920, height: 1080 }, { width: 3200, height: 1760 }]) {
    await page.setViewportSize(viewport);
    await expect.poll(async () => (await board.boundingBox())!.height).toBeGreaterThan(viewport.height * .85);
    await page.screenshot({ path: testInfo.outputPath(`desktop-game-${viewport.width}.png`) });
    await expect(board).toBeInViewport({ ratio: 1 });
    await expect(next).toBeInViewport({ ratio: 1 });
    await expect(visit.getByTestId('visit-total')).toBeInViewport({ ratio: 1 });
    expect((await next.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    await expect.poll(() => score.evaluate(element => parseFloat(getComputedStyle(element).fontSize)))
      .toBeGreaterThanOrEqual(viewport.height * .06);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  }

  const before = await Promise.all([board.boundingBox(), visit.boundingBox()]);
  await clickT20(page);
  await expect(page.getByTestId('visit-total')).toHaveText('60');
  await expect.poll(() => Promise.all([board.boundingBox(), visit.boundingBox()])).toEqual(before);

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect.poll(() => Boolean(offerMissReview)).toBe(true);
  offerMissReview!();
  const prompt = visit.getByRole('button', { name: 'Fehlwürfe prüfen', exact: true });
  await expect(prompt).toBeInViewport({ ratio: 1 });
  expect(await prompt.locator('.mantine-Button-label').evaluate(label => label.scrollWidth <= label.clientWidth)).toBe(true);
  await prompt.click();
  await expect(page.getByRole('dialog', { name: 'Fehlwürfe prüfen' })).toBeVisible();
});

test('keeps multiplayer scores and their pagination visible on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await setupLocalMatch(page, ['Ben', 'Jan', 'Marco', 'Lena', 'Nora'], 301);
  const scores = page.locator('[data-grid-item="scores"]');
  const slide = scores.locator('[data-score-page]:not([inert])');
  const nextPage = scores.getByRole('button', { name: 'Seite 2 von 2', exact: true });
  await expect(nextPage).toBeInViewport({ ratio: 1 });
  for (const name of ['Ben', 'Jan', 'Marco']) {
    const score = slide.locator(`[data-player="${name}"]`).getByText('301', { exact: true });
    await expect(score).toBeInViewport({ ratio: 1 });
  }
  await nextPage.click();
  await expect(slide.locator('[data-player="Nora"]').getByText('301', { exact: true })).toBeInViewport({ ratio: 1 });
});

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
