import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_CHANGED_EVENT, startVisiblePolling } from '../../src/client/lib/visiblePolling';

let hidden=false;
beforeEach(()=>{
  vi.useFakeTimers();
  const document = new EventTarget(); Object.defineProperty(document,'hidden',{get:()=>hidden});
  vi.stubGlobal('document',document); vi.stubGlobal('window',new EventTarget()); hidden=false;
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
async function settle(){await vi.advanceTimersByTimeAsync(0);}
function visibility(value:boolean){hidden=value;document.dispatchEvent(new Event('visibilitychange'));}

describe('visibility-aware UI polling',()=>{
  it('does no hidden reads, aborts an in-flight UI read, and immediately refreshes on return',async()=>{
    const signals:AbortSignal[]=[];
    const read=vi.fn(async(signal:AbortSignal)=>{signals.push(signal);});
    visibility(true);const poll=startVisiblePolling(read,1500);await settle();
    await vi.advanceTimersByTimeAsync(10_000);expect(read).not.toHaveBeenCalled();
    visibility(false);await settle();expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1500);expect(read).toHaveBeenCalledTimes(2);
    visibility(true);await vi.advanceTimersByTimeAsync(10_000);expect(read).toHaveBeenCalledTimes(2);
    visibility(false);await settle();expect(read).toHaveBeenCalledTimes(3);
    poll.stop();await vi.advanceTimersByTimeAsync(10_000);expect(read).toHaveBeenCalledTimes(3);
    const pending=vi.fn((signal:AbortSignal)=>{signals.push(signal);return new Promise<void>(()=>{});});
    const busy=startVisiblePolling(pending,1500);await settle();visibility(true);expect(signals.at(-1)?.aborted).toBe(true);busy.stop();
  });
  it.each([401,403])('stops repeating HTTP %s, then restarts when access changes',async status=>{
    const read=vi.fn().mockRejectedValueOnce(Object.assign(new Error('Denied'),{status})).mockResolvedValue(undefined);
    const poll=startVisiblePolling(read,2000);await settle();
    await vi.advanceTimersByTimeAsync(120_000);expect(read).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event(ACCESS_CHANGED_EVENT));await settle();expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);expect(read).toHaveBeenCalledTimes(3);poll.stop();
  });
  it('backs off network errors and never overlaps requests',async()=>{
    const read=vi.fn().mockRejectedValueOnce(new Error('Network')).mockResolvedValue(undefined);
    const poll=startVisiblePolling(read,2000);await settle();await vi.advanceTimersByTimeAsync(3999);expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);expect(read).toHaveBeenCalledTimes(2);poll.stop();
    let complete:()=>void=()=>{};
    const slow=vi.fn(()=>new Promise<void>(resolve=>{complete=resolve;}));
    const busy=startVisiblePolling(slow,1500);await settle();void busy.refresh();await vi.advanceTimersByTimeAsync(5000);expect(slow).toHaveBeenCalledTimes(1);
    complete();await settle();await vi.advanceTimersByTimeAsync(1500);expect(slow).toHaveBeenCalledTimes(2);busy.stop();
  });
  it('ignores a late result from an aborted access context and cleans up listeners',async()=>{
    const reads:AbortSignal[]=[];const read=vi.fn(async(signal:AbortSignal)=>{reads.push(signal);await new Promise<void>(resolve=>setTimeout(resolve,5000));});
    const poll=startVisiblePolling(read,1500);await settle();window.dispatchEvent(new Event(ACCESS_CHANGED_EVENT));await settle();
    expect(reads[0].aborted).toBe(true);expect(read).toHaveBeenCalledTimes(2);poll.stop();
    window.dispatchEvent(new Event(ACCESS_CHANGED_EVENT));visibility(false);await vi.advanceTimersByTimeAsync(10_000);expect(read).toHaveBeenCalledTimes(2);
  });
});
