import {expect, type Page} from '@playwright/test';
import {test} from './dartbrain-fixtures';
import {clickBoard,clickS20,clickT19,clickT20,setupLocalMatch,submitVisit,selectLocalSetting,fillLocalSetting} from './appHelpers';

async function benHistory(page:Page){
 const profiles=await (await page.request.get('/api/dartbrain/profiles')).json();
 const ben=profiles.find((p:{name:string})=>p.name==='Ben');
 return (await page.request.get('/api/dartbrain/profiles/'+ben.id)).json();
}
async function numbers(page:Page,points:number,darts:number,average:string){
 await expect(page.getByTestId('profile-stat-points')).toHaveText(String(points));
 await expect(page.getByTestId('profile-stat-darts')).toHaveText(String(darts));
 await expect(page.getByTestId('profile-stat-average')).toHaveText(average);
 await expect(page.getByTestId('profile-stat-matches')).toHaveText('0 / 0');
}
async function overview(page:Page){
 await page.getByRole('button',{name:'Startseite',exact:true}).click();
 await page.getByRole('button',{name:'Statistiken',exact:true}).click();
}

test('keeps the first 301 visit, replaces its correction, resumes once and retains both statistic routes after abandonment',async({page,dartbrainServer},info)=>{
 test.setTimeout(60000);
 await page.addInitScript(()=>{localStorage.setItem('dartbrain.play.advance','off');localStorage.setItem('dartbrain.play.effects','off');});
 await setupLocalMatch(page,['Ben'],301);
 const matchId=new URL(page.url()).pathname.split('/').at(-1)!;
 await clickT20(page);await clickS20(page);await clickT19(page);await submitVisit(page);
 await expect.poll(async()=> (await benHistory(page)).matches[0]?.points).toBe(137);
 await dartbrainServer.restart();await page.reload();
 await expect(page.getByTestId('dartboard')).toHaveAttribute('data-can-throw','true');
 await overview(page);await numbers(page,137,3,'137,0');
 await expect(page.getByText('Matchsiege und Niederlagen zählen erst', {exact:false})).toBeVisible();
 await page.getByRole('button',{name:'Startseite',exact:true}).click();
 await page.getByRole('button',{name:'Spiel fortsetzen',exact:true}).click();
 await page.getByRole('button',{name:'Zurück',exact:true}).click();
 await page.getByRole('button',{name:/^Wurf 2 korrigieren:/}).click();
 const edit=page.getByRole('dialog',{name:'Ben · Dart 2',exact:true});
 await edit.getByText('2×',{exact:true}).click();
 await edit.getByRole('button',{name:'20',exact:true}).click();
 await edit.getByRole('button',{name:'40 Punkte bestätigen',exact:true}).click();
 await expect(edit).toHaveCount(0);await submitVisit(page);
 await overview(page);await numbers(page,157,3,'157,0');
 await page.getByRole('tab',{name:'Matchverlauf',exact:true}).click();
 await expect(page.getByText('Ohne Matchwertung',{exact:true})).toBeVisible();
 await expect(page.getByText('Verloren',{exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Startseite',exact:true}).click();
 const game=page.getByTestId('home-game-'+matchId);
 await game.getByRole('button',{name:'Spiel beenden',exact:true}).click();
 const endDialog=page.getByRole('dialog',{name:'Spiel beenden?',exact:true});
 await expect(endDialog.getByText('Unbestätigte Würfe und Checkouts werden verworfen.',{exact:false})).toBeVisible();
 await endDialog.getByRole('button',{name:'Ja, Spiel beenden',exact:true}).click();
 await expect(game).toHaveCount(0);
 await page.getByRole('button',{name:'Spielerprofile',exact:true}).click();
 await page.getByRole('button',{name:'Ben öffnen',exact:true}).click();
 await page.getByRole('button',{name:'Statistik von Ben',exact:true}).click();
 await numbers(page,157,3,'157,0');
 await page.getByText('Letztes Spiel',{exact:true}).click();
 await numbers(page,157,3,'157,0');
 const legs=page.getByRole('region',{name:'Legs im letzten Spiel'});
 await expect(legs.getByRole('rowheader')).toHaveText('1 · Unvollständig');
 await expect(legs.getByRole('cell')).toHaveText(['157','3','157,0']);
 await page.getByRole('tab',{name:'Matchverlauf',exact:true}).click();
 await expect(page.getByRole('article')).toHaveCount(1);
 await expect(page.getByRole('article').getByText('Ohne Matchwertung',{exact:true})).toBeVisible();
 await page.screenshot({path:info.outputPath('partial-profile-statistics.png'),fullPage:true});
 await dartbrainServer.restart();await page.reload();
 await page.getByRole('button',{name:'Ben öffnen',exact:true}).click();
 await page.getByRole('button',{name:'Statistik von Ben',exact:true}).click();
 await numbers(page,157,3,'157,0');
 const history=await benHistory(page);expect(history.matches).toHaveLength(1);
 expect(history.matches[0]).toMatchObject({points:157,darts:3,completed:false,won:false,legs:0,legsWon:0});
 await overview(page);await numbers(page,157,3,'157,0');
});

test('counts a completed 301 leg before the match result and awards one win only after natural completion',async({page,dartbrainServer})=>{
 test.setTimeout(60000);
 await page.addInitScript(()=>{localStorage.setItem('dartbrain.play.advance','off');localStorage.setItem('dartbrain.play.effects','off');});
 await page.request.post('/api/dartbrain/profiles',{data:{name:'Ben',avatarId:null}});
 await page.goto('/');await page.getByRole('button',{name:'Spielen',exact:true}).click();
 await page.getByRole('group',{name:'Spieler auswählen'}).getByRole('button',{name:'Ben',exact:true}).click();
 await selectLocalSetting(page, 'Startpunktzahl', '301');
 await selectLocalSetting(page, 'Legs zum Sieg', '2');
 await fillLocalSetting(page, 'Gewinnsätze', '1');
 await page.getByRole('button',{name:'Spiel erstellen',exact:true}).click();
 const winLeg=async()=>{
  await clickT20(page);await clickT20(page);await clickT20(page);await submitVisit(page);
  await clickT20(page);await clickT19(page);
  const angle=144*Math.PI/180,r=366000;
  await clickBoard(page,Math.round(500000+r*Math.sin(angle)),Math.round(500000+r*Math.cos(angle)));
  await submitVisit(page);
 };
 await winLeg();
 await expect.poll(async()=> (await benHistory(page)).matches[0]?.legs).toBe(1);
 expect((await benHistory(page)).matches[0]).toMatchObject({completed:false,won:false,legsWon:1,points:301,darts:6});
 await dartbrainServer.restart();await page.reload();
 await winLeg();
 await expect.poll(async()=> (await benHistory(page)).matches[0]?.won).toBe(true);
 const result=(await benHistory(page)).matches;expect(result).toHaveLength(1);
 expect(result[0]).toMatchObject({won:true,legs:2,legsWon:2,points:602,darts:12});
 await page.reload();expect((await benHistory(page)).matches).toHaveLength(1);
 await overview(page);
 await expect(page.getByTestId('profile-stat-matches')).toHaveText('1 / 1');
 await expect(page.getByTestId('profile-stat-points')).toHaveText('602');
 await expect(page.getByTestId('profile-stat-average')).toHaveText('150,5');
});
