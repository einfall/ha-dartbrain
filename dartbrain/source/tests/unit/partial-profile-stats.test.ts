import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {makeDart,makeMatch,playVisit,throwDart} from '../helpers';
import type {MatchState} from '../../src/shared/types';
import {summarizeProfile,summarizeOpponents} from '../../src/shared/profiles';
import {closeProfileDatabase,profileDatabase,profileHistory,recordProfileMatch,saveProfile} from '../../src/server/profiles';
import {checkpointLocalMatch,forgetLocalMatch,recoverLocalMatches} from '../../src/server/localMatchStorage';
import {applyBackup,exportBackup,previewBackup} from '../../src/server/backup';

let dir:string;
beforeEach(()=>{dir=mkdtempSync(join(tmpdir(),'dart-partial-profile-'));vi.stubEnv('DARTBRAIN_DATA_DIR',dir);recoverLocalMatches(new Map());});
afterEach(()=>{closeProfileDatabase();vi.unstubAllEnvs();rmSync(dir,{recursive:true,force:true});});
function game(id='partial') {
 const profile=saveProfile({name:'Ben'});
 const match=makeMatch({id,localMatch:true,createdAt:Date.now()-86400000,players:[{id:'p1',profileId:profile.id,name:profile.name}],settings:{startScore:301,legsToWinSet:2}});
 return {profile,match};
}
function save(match:MatchState){checkpointLocalMatch(match,{predecessor:'lobby'});}

it('stores the first settled301 visit, replaces corrected values, resumes once and keeps cancelled statistics after source expiry',()=>{
 let {profile,match}=game();
 save(match);expect(profileHistory(profile.id).matches).toHaveLength(0);
 save(throwDart(match,'p1','T20').match);expect(profileHistory(profile.id).matches).toHaveLength(0);
 match=playVisit(match,'p1',['T20','T20','T20']);save(match);save(match);
 let result=profileHistory(profile.id).matches;
 expect(result).toHaveLength(1);
 expect(result[0]).toMatchObject({completed:false,won:false,points:180,darts:3,legs:0,openLegStats:{points:180,darts:3,hits:{T20:3}}});
 expect(summarizeProfile(result)).toMatchObject({matches:0,wins:0,points:180,darts:3,legs:0});
 closeProfileDatabase();const resumed=new Map<string,MatchState>();recoverLocalMatches(resumed);match=resumed.get(match.id)!;
 expect(profileHistory(profile.id).matches).toHaveLength(1);
 // Historical in-place edits are also used by legacy evidence/correction callers.
 match.visits[0].darts[0]=makeDart('S20');save(match);
 expect(profileHistory(profile.id).matches[0]).toMatchObject({points:140,darts:3,bestVisit:140,count180:0,openLegStats:{hits:{S20:1,T20:2}}});
 match=playVisit(match,'p1',['S20','S20','S20']);save(match);
 expect(profileHistory(profile.id).matches[0]).toMatchObject({points:200,darts:6});
 const cancelled={...match,status:'finished' as const,winnerId:null,finishedAt:Date.now()};save(cancelled);forgetLocalMatch(match.id);
 closeProfileDatabase();recoverLocalMatches(new Map());
 result=profileHistory(profile.id).matches;
 expect(result).toHaveLength(1);expect(summarizeProfile(result)).toMatchObject({matches:0,wins:0,points:200,darts:6,legs:0});
});

it('counts completed legs in a partial match and awards a match win only on the regular final result',()=>{
 let {profile,match}=game();
 for(let leg=0;leg<2;leg++){
  match=playVisit(match,'p1',['T20','T20','T20']);save(match);
  match=playVisit(match,'p1',['S20','T17','DB']);save(match);
  const history=profileHistory(profile.id).matches;
  expect(history).toHaveLength(1);
  expect(summarizeProfile(history)).toMatchObject({matches:leg,wins:leg,points:301*(leg+1),darts:6*(leg+1),legs:leg+1,legsWon:leg+1});
  expect(history[0].legStats).toHaveLength(leg+1);
  expect(history[0].openLegStats).toBeUndefined();
 }
 const final=profileHistory(profile.id).matches[0];expect(final.completed).toBeUndefined();expect(final.won).toBe(true);
 recordProfileMatch(match);closeProfileDatabase();recoverLocalMatches(new Map());
 expect(summarizeProfile(profileHistory(profile.id).matches)).toMatchObject({matches:1,wins:1,points:602,darts:12,legs:2});
});

it('does not turn a departure winner into a regular win or an opponent loss',()=>{
 const ben=saveProfile({name:'Ben'}),anna=saveProfile({name:'Anna'});
 const match=playVisit(makeMatch({players:[{id:'p1',profileId:ben.id,name:'Ben'},{id:'p2',profileId:anna.id,name:'Anna'}],settings:{startScore:301}}),'p1',['S20','S20','S20']);
 recordProfileMatch({...match,status:'finished',finishedAt:Date.now(),winnerId:'p1'});
 const history=profileHistory(ben.id).matches;
 expect(summarizeProfile(history)).toMatchObject({matches:0,wins:0,points:60,darts:3});
 expect(summarizeOpponents(history)).toEqual([]);
 expect(profileHistory(anna.id).matches).toHaveLength(0);
});

it('removes a partial contribution when its only settled visit is deleted',()=>{
 let {profile,match}=game();match=playVisit(match,'p1',['S20','S20','S20']);save(match);
 save({...match,visits:[]});expect(profileHistory(profile.id).matches).toEqual([]);
});

it('rolls profile and checkpoint history back together when statistics cannot be committed',()=>{
 let {profile,match}=game();match=playVisit(match,'p1',['S20','S20','S20']);save(match);
 const next=playVisit(match,'p1',['S20','S20','S20']);
 profileDatabase().exec("CREATE TRIGGER reject_profile BEFORE UPDATE ON results BEGIN SELECT RAISE(ABORT,'profile disk failure'); END");
 expect(()=>save(next)).toThrow(/profile disk failure/);
 expect(profileHistory(profile.id).matches[0].points).toBe(60);
 const restored=new Map<string,MatchState>();recoverLocalMatches(restored);expect(restored.get(match.id)?.visits).toHaveLength(1);
 profileDatabase().exec('DROP TRIGGER reject_profile');save(next);
 expect(profileHistory(profile.id).matches[0]).toMatchObject({points:120,darts:6});
});

it('backfills expired legacy checkpoints only by explicit profileId, without assigning same-name guest throws',()=>{
 const {profile,match}=game('explicit');
 const first=playVisit(match,'p1',['T20','T20','T20']);first.expiresAt=0;
 const guest=playVisit(makeMatch({id:'guest',localMatch:true,players:[{id:'p1',name:'Ben'}]}),'p1',['S20','S20','S20']);guest.expiresAt=0;
 for(const source of [first,guest])profileDatabase().prepare('INSERT INTO local_matches(id,predecessor,state,seats) VALUES (?,?,?,?)').run(source.id,'legacy',JSON.stringify(source),'[]');
 recoverLocalMatches(new Map());recoverLocalMatches(new Map());
 const results=profileHistory(profile.id).matches;
 expect(results).toHaveLength(1);expect(results[0]).toMatchObject({matchId:'explicit',points:180,darts:3,completed:false});
 expect(profileDatabase().prepare('SELECT * FROM local_matches').all()).toHaveLength(0);
});

it('preserves partial scoring/open-leg markers through backup and upgrades a partial import to the natural final once',()=>{
 let {profile,match}=game();match=playVisit(match,'p1',['T20','T20','T20']);save(match);
 const partial=exportBackup();
 profileDatabase().prepare('DELETE FROM results').run();
 const apply=(backup:ReturnType<typeof exportBackup>)=>applyBackup({backup,revision:previewBackup(backup).revision,choices:{},importSettings:false},'a'.repeat(64));
 apply(partial);apply(partial);
 expect(profileHistory(profile.id).matches).toMatchObject([{completed:false,points:180,darts:3,openLegStats:{points:180}}]);
 for(let leg=0;leg<2;leg++){
  if(leg)match=playVisit(match,'p1',['T20','T20','T20']);
  match=playVisit(match,'p1',['S20','T17','DB']);
 }
 recordProfileMatch(match);const final=exportBackup();
 profileDatabase().prepare('DELETE FROM results').run();apply(partial);apply(final);apply(final);apply(partial);
 expect(summarizeProfile(profileHistory(profile.id).matches)).toMatchObject({matches:1,wins:1,points:602,darts:12});
});

it('keeps a completed archive ahead of a stale partial checkpoint and refuses to resume that old state',()=>{
 let {profile,match}=game();match=playVisit(match,'p1',['T20','T20','T20']);save(match);
 const stale=match;
 for(let leg=0;leg<2;leg++){
  if(leg)match=playVisit(match,'p1',['T20','T20','T20']);
  match=playVisit(match,'p1',['S20','T17','DB']);
 }
 recordProfileMatch(match);
 // A later old-page checkpoint cannot turn an imported regular result back into partial scoring.
 save(stale);recordProfileMatch(stale);
 expect(summarizeProfile(profileHistory(profile.id).matches)).toMatchObject({matches:1,wins:1,points:602,darts:12});
 closeProfileDatabase();const restored=new Map<string,MatchState>();recoverLocalMatches(restored);
 expect(restored.has(stale.id)).toBe(false);
 expect(summarizeProfile(profileHistory(profile.id).matches)).toMatchObject({matches:1,wins:1,points:602,darts:12});
 expect(profileDatabase().prepare('SELECT * FROM local_matches WHERE id=?').all(stale.id)).toHaveLength(0);
});

it('does not replace a later completed archive with an older finished checkpoint but allows equal-time evidence corrections',()=>{
 let {profile,match}=game();
 for(let leg=0;leg<2;leg++){
  match=playVisit(match,'p1',['T20','T20','T20']);
  match=playVisit(match,'p1',['S20','T17','DB']);
 }
 const final={...match,finishedAt:2000};recordProfileMatch(final);
 const earlier={...match,finishedAt:1000,legs:match.legs.map(leg=>({...leg,visits:[{playerId:'p1',visitNumber:0,voided:false,darts:[makeDart('miss')]},...leg.visits]}))};
 recordProfileMatch(earlier);expect(profileHistory(profile.id).matches[0]).toMatchObject({finishedAt:2000,points:602,darts:12});
 const corrected={...earlier,finishedAt:2000};recordProfileMatch(corrected);
 expect(profileHistory(profile.id).matches[0]).toMatchObject({finishedAt:2000,points:602,darts:18});
});
