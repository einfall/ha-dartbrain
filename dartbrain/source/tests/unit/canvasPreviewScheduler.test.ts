import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAMERA_PREVIEW_INTERVAL_MS, startCanvasPreview } from '../../src/client/lib/canvasPreview';
let hidden=false;
beforeEach(()=>{vi.useFakeTimers();hidden=false;const document=new EventTarget();Object.defineProperty(document,'hidden',{get:()=>hidden});vi.stubGlobal('document',document);});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
function fixture(){const drawImage=vi.fn();return {source:{width:960,height:960} as HTMLCanvasElement,target:{width:0,height:0,getContext:()=>({drawImage})} as unknown as HTMLCanvasElement,drawImage};}
describe('camera settings preview',()=>{
  it('paints a static calibration canvas once, and repaints a capture/lens invalidation',async()=>{
    const {source,target,drawImage}=fixture();const stop=startCanvasPreview(source,target,false);
    await vi.advanceTimersByTimeAsync(30_000);expect(drawImage).toHaveBeenCalledTimes(1);expect(target.width).toBe(960);
    stop();const updated=startCanvasPreview(source,target,false);expect(drawImage).toHaveBeenCalledTimes(2);updated();
  });
  it('caps live draws, pauses while hidden, and resumes immediately without leaving a timer',async()=>{
    const {source,target,drawImage}=fixture();const stop=startCanvasPreview(source,target,true);
    await vi.advanceTimersByTimeAsync(1000);expect(drawImage).toHaveBeenCalledTimes(1+1000/CAMERA_PREVIEW_INTERVAL_MS);
    hidden=true;document.dispatchEvent(new Event('visibilitychange'));await vi.advanceTimersByTimeAsync(10_000);expect(drawImage).toHaveBeenCalledTimes(11);
    hidden=false;document.dispatchEvent(new Event('visibilitychange'));expect(drawImage).toHaveBeenCalledTimes(12);
    stop();await vi.advanceTimersByTimeAsync(10_000);expect(drawImage).toHaveBeenCalledTimes(12);
  });
});
