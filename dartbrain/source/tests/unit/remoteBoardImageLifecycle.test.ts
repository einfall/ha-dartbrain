import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { RemoteBoardImage } from '../../src/client/components/RemoteBoardImage';

// Model React's DOM commit separately from passive effect cleanup: that ordering is the
// important race when a fresh JPEG arrives while the previous object URL is displayed.
const hooks=vi.hoisted(()=>({cursor:0,slots:[] as Array<{value?:unknown;deps?:readonly unknown[];cleanup?:()=>void}>,effects:[] as Array<()=>void>}));
vi.mock('react',()=>{
 const slot=()=>hooks.slots[hooks.cursor++]??(hooks.slots[hooks.cursor-1]={});
 const changed=(a:readonly unknown[]|undefined,b:readonly unknown[])=>!a||a.length!==b.length||b.some((v,i)=>!Object.is(v,a[i]));
 return {
  useRef:(value:unknown)=>{const s=slot();return s.value??={current:value};},
  useState:(value:unknown)=>{const s=slot();if(!('value'in s))s.value=value;return [s.value,(v:unknown)=>{s.value=typeof v==='function'?v(s.value):v;}];},
  useEffect:(effect:()=>void|(()=>void),deps:readonly unknown[])=>{const s=slot();if(changed(s.deps,deps)){s.deps=deps;hooks.effects.push(()=>{s.cleanup?.();s.cleanup=effect()??undefined;});}},
 };
});
const fetchImage=vi.fn<typeof fetch>(),revoke=vi.fn<(url:string)=>void>();
let sequence=0;
const decodes:Array<()=>void>=[];
class PendingImage {src='';decode(){return new Promise<void>(resolve=>decodes.push(resolve));}}
const first={image:'/api/dartbrain/camera-preview/11111111-2222-4333-a444-555555555555',capturedAt:1};
let displayedUrl:string|undefined;
function render(frame=first){
 hooks.cursor=0;
 const tree=RemoteBoardImage({frame:{...frame,capturedAt:frame.capturedAt||Date.now()},label:'iPhone'});
 const content=(tree as ReactElement<{children:ReactElement<{src?:string}>}>).props.children;
 displayedUrl=content.type==='img'?content.props.src:undefined;
 return displayedUrl;
}
function commit(){for(const effect of hooks.effects.splice(0))effect();}
async function settle(){for(let i=0;i<8;i++)await Promise.resolve();}
beforeEach(()=>{
 hooks.cursor=0;hooks.slots=[];hooks.effects=[];sequence=0;decodes.length=0;displayedUrl=undefined;
 vi.stubGlobal('Image',PendingImage);
 vi.spyOn(URL,'createObjectURL').mockImplementation(()=>'blob:preview-'+(++sequence));
 vi.spyOn(URL,'revokeObjectURL').mockImplementation(url=>revoke(url));
 vi.stubGlobal('fetch',fetchImage);fetchImage.mockReset().mockImplementation(async()=>({ok:true,blob:async()=>new Blob(['jpeg'],{type:'image/jpeg'})}) as Response);
 revoke.mockReset();
});
afterEach(()=>{for(const slot of hooks.slots)slot.cleanup?.();hooks.slots=[];vi.restoreAllMocks();vi.unstubAllGlobals();});
it('decodes new JPEGs before display and retains each displayed URL until its replacement DOM commit',async()=>{
 const current={...first,capturedAt:Date.now()};
 render(current);commit();await settle();
 expect(sequence).toBe(1);expect(render(current)).toBeUndefined();commit();
 decodes.shift()!();await settle();expect(render(current)).toBe('blob:preview-1');commit();
 expect(revoke).not.toHaveBeenCalled();
 const next={image:first.image.replace('11111111','99999999'),capturedAt:Date.now()+1};
 expect(render(next)).toBe('blob:preview-1');commit();await settle();
 // The old fetch effect is gone, but the displayed image still owns its URL.
 expect(revoke).not.toHaveBeenCalled();expect(render(next)).toBe('blob:preview-1');commit();
 decodes.shift()!();await settle();
 expect(render(next)).toBe('blob:preview-2');expect(revoke).not.toHaveBeenCalled();commit();
 expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:preview-1');
 render({...next});commit();await settle();expect(fetchImage).toHaveBeenCalledTimes(2);
});
it('releases pending decodes on source change and every owned URL on unmount',async()=>{
 const current={...first,capturedAt:Date.now()};render(current);commit();await settle();
 const next={...current,image:first.image.replace('11111111','99999999')};render(next);commit();await settle();
 expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:preview-1');
 const pending=decodes.splice(0);for(const slot of hooks.slots)slot.cleanup?.();hooks.slots=[];
 expect(revoke).toHaveBeenCalledWith('blob:preview-2');
 for(const resolve of pending)resolve();await settle();
 expect(revoke).toHaveBeenCalledTimes(2);
});
