import {it,expect} from 'vitest';
import {makeMatch,throwDart} from '../helpers';
import {deleteDartFromMatch,viewOf} from '../../src/server/match';
import {dartSlotVersion} from '../../src/shared/visitEdits';
it('deletes a middle false hit without a miss and keeps remaining dart identities',()=>{
 let m=makeMatch({localMatch:true});for(const label of ['S20','T20','D20'])m=throwDart(m,'p1',label).match;
 const ids=m.currentVisit!.darts.map(d=>d.id),removed=m.currentVisit!.darts[1];
 const r=deleteDartFromMatch(m,m.currentVisit!.id!,removed.id!,dartSlotVersion(removed));if(!r.success)throw Error(r.error);
 expect(r.match.currentVisit!.darts.map(d=>d.id)).toEqual([ids[0],ids[2]]);
 expect(r.match.currentVisit!.darts.map(d=>d.score.label)).toEqual(['S20','D20']);
 expect(r.match.currentVisit!.locked).toBe(false);expect(r.match.legs).toHaveLength(0);
 expect(deleteDartFromMatch(r.match,m.currentVisit!.id!,removed.id!,dartSlotVersion(removed)).success).toBe(false);
});
it('rejects stale/foreign visit and changed dart versions',()=>{
 const m=throwDart(makeMatch(),'p1','T20').match,d=m.currentVisit!.darts[0];
 expect(deleteDartFromMatch(m,'other',d.id!,dartSlotVersion(d)).success).toBe(false);
 expect(deleteDartFromMatch(m,m.currentVisit!.id!,d.id!,'stale').success).toBe(false);
 expect(m.currentVisit!.darts).toHaveLength(1);
});
it('removes a final checkout preview without committing a leg or inventing a missed dart',()=>{
 const m=throwDart(makeMatch({localMatch:true,settings:{startScore:40}}),'p1','D20').match,d=m.currentVisit!.darts[0];
 expect(viewOf(m).checkout).toBeDefined();
 const r=deleteDartFromMatch(m,m.currentVisit!.id!,d.id!,dartSlotVersion(d));if(!r.success)throw Error(r.error);
 expect(r.match.currentVisit).toBeUndefined();expect(viewOf(r.match).checkout).toBeUndefined();expect(r.match.legs).toHaveLength(0);
});
