import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {waitForFreshCameraFrame} from '../../src/client/vision/camera';
import {prefersInlineFullscreen} from '../../src/client/components/FullscreenButton';
beforeEach(()=>vi.useFakeTimers());afterEach(()=>vi.useRealTimers());
const camera=()=>({srcObject:{},videoWidth:960,videoHeight:960,readyState:4,currentTime:1,paused:false,play:vi.fn(async()=>{})});
it('resumes a paused source and requires advancing media time despite a ready old picture',async()=>{
 const v=camera();v.paused=true;const ready=waitForFreshCameraFrame(v as unknown as HTMLVideoElement,100);
 expect(v.play).toHaveBeenCalledOnce();await vi.advanceTimersByTimeAsync(25);v.currentTime=2;
 await vi.advanceTimersByTimeAsync(25);await ready;
});
it('rejects a stalled source instead of evaluating an old dart or claiming an empty board',async()=>{
 const v=camera();const ready=waitForFreshCameraFrame(v as unknown as HTMLVideoElement,100);
 const rejected=expect(ready).rejects.toThrow('Kein aktuelles Kamerabild');await vi.advanceTimersByTimeAsync(125);await rejected;
});
it('rejects a camera switch while waiting and cancels its video callback',async()=>{
 const v={...camera(),requestVideoFrameCallback:vi.fn(()=>42),cancelVideoFrameCallback:vi.fn()};
 const ready=waitForFreshCameraFrame(v as unknown as HTMLVideoElement,100);const rejected=expect(ready).rejects.toThrow('Kameraverbindung');
 v.srcObject={};await vi.advanceTimersByTimeAsync(25);await rejected;expect(v.cancelVideoFrameCallback).toHaveBeenCalledWith(42);
});
it('recognizes iPad desktop identity and iPhone Firefox without disabling desktop Firefox fullscreen',()=>{
 expect(prefersInlineFullscreen({userAgent:'Mozilla FxiOS iPhone',platform:'iPhone',maxTouchPoints:5})).toBe(true);
 expect(prefersInlineFullscreen({userAgent:'Mozilla Macintosh',platform:'MacIntel',maxTouchPoints:5})).toBe(true);
 expect(prefersInlineFullscreen({userAgent:'Firefox',platform:'Linux x86_64',maxTouchPoints:0})).toBe(false);
});
