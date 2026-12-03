import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CameraControlRequest } from '../../src/shared/cameraControl';
import { useCameraControl } from '../../src/client/hooks/useCameraControl';

// Small lifecycle harness: preserve hook slots across renders so changing the settings tab
// really updates polling targets while an earlier device's request is still in flight.
const hooks = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as Array<{ value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }>,
}));
vi.mock('react', () => {
  const slot = () => hooks.slots[hooks.cursor++] ?? (hooks.slots[hooks.cursor - 1] = {});
  const changed = (previous: readonly unknown[] | undefined, next: readonly unknown[]) =>
    !previous || previous.length !== next.length || next.some((value, index) => !Object.is(value, previous[index]));
  return {
    useRef: (initial: unknown) => {
      const current = slot();
      return current.value ??= { current: initial };
    },
    useState: (initial: unknown) => {
      const current = slot();
      if (!('value' in current)) current.value = initial;
      return [current.value, (next: unknown) => {
        current.value = typeof next === 'function' ? next(current.value) : next;
      }];
    },
    useCallback: (callback: unknown, deps: readonly unknown[]) => {
      const current = slot();
      if (changed(current.deps, deps)) { current.value = callback; current.deps = deps; }
      return current.value;
    },
    useEffect: (effect: () => (() => void) | undefined, deps: readonly unknown[]) => {
      const current = slot();
      if (changed(current.deps, deps)) {
        current.cleanup?.(); current.cleanup = effect() ?? undefined; current.deps = deps;
      }
    },
  };
});

const send = vi.fn<(message: object) => void>();
const OLD = 'camera-old';
const OTHER = 'camera-other';
const messages = () => send.mock.calls.map(([message]) => message as CameraControlRequest);
const render = (targets: readonly string[], connected = true, liveTargets:readonly string[] = []) => {
  hooks.cursor = 0;
  return useCameraControl(send, connected, targets, liveTargets);
};
function acknowledge(control: ReturnType<typeof render>, request: CameraControlRequest) {
  control.handleMessage({ type: 'camera_control_state', deviceId: request.deviceId,
    requestId: request.requestId, label: request.deviceId });
}

beforeEach(() => { vi.useFakeTimers(); hooks.slots = []; hooks.cursor = 0; send.mockClear(); });
afterEach(() => {
  for (const slot of hooks.slots) slot.cleanup?.();
  expect(vi.getTimerCount()).toBe(0);
  hooks.slots = []; vi.useRealTimers();
});

describe('private camera preview polling', () => {
  it('deduplicates one camera selected by both the board and settings, including later polls', () => {
    const control = render([OLD, OLD]);
    expect(messages()).toMatchObject([{ deviceId: OLD, action: { kind: 'preview' } }]);
    acknowledge(control, messages()[0]);
    vi.advanceTimersByTime(1500);
    expect(messages().map(message => message.deviceId)).toEqual([OLD, OLD]);
  });

  it('polls different board/settings cameras independently while one is still waiting', () => {
    const control = render([OLD, OTHER]);
    expect(messages().map(message => message.deviceId)).toEqual([OLD, OTHER]);
    acknowledge(control, messages()[0]);
    vi.advanceTimersByTime(1500);
    expect(messages().map(message => message.deviceId)).toEqual([OLD, OTHER, OLD]);
  });

  it.each([
    { event: 'switching to another settings tab', targets: [OTHER] },
    { event: 'closing the camera menu', targets: [] },
  ])('delivers one bounded cancellation to the old device after $event and a preview timeout', ({ targets }) => {
    let control = render([OLD]);
    const oldPreview = messages()[0];
    control.request(OLD, { kind: 'calibration_cancel' });
    expect(messages()).toHaveLength(1); // Cancellation is behind the outstanding preview.
    control = render(targets);
    vi.advanceTimersByTime(11_999);
    expect(messages().filter(message => message.action.kind === 'calibration_cancel')).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(messages().filter(message => message.action.kind === 'calibration_cancel'))
      .toMatchObject([{ deviceId: OLD, action: { kind: 'calibration_cancel' } }]);
    // A reply from the retired preview cannot acknowledge or redirect its cancellation retry.
    acknowledge(control, oldPreview);
    vi.advanceTimersByTime(60_000);
    expect(messages().filter(message => message.deviceId === OLD).map(message => message.action.kind))
      .toEqual(['preview', 'calibration_cancel']);
    expect(messages().filter(message => message.deviceId === OTHER && message.action.kind === 'calibration_cancel'))
      .toEqual([]);
  });
});

const snapshot=(active=true,calibrating=false)=>({cameraActive:active,cameraDeviceId:'physical',calibration:calibrating?{active:true}:null} as import('../../src/shared/cameraControl').CameraControlSnapshot);
it('polls state rather than JPEGs while native video is current, then resumes fallback when video stops',()=>{
 let control=render([OLD],true,[OLD]);expect(messages()[0].action.kind).toBe('read');
 acknowledge(control,messages()[0]);vi.advanceTimersByTime(1500);expect(messages().at(-1)?.action.kind).toBe('read');
 acknowledge(control,messages().at(-1)!);control=render([OLD],true,[]);
 expect(messages().at(-1)?.action.kind).toBe('preview');
});
it('keeps an explicit frozen calibration frame without repeated JPEG captures during reads or lens edits',()=>{
 let control=render([OLD]);acknowledge(control,messages()[0]);
 control.request(OLD,{kind:'calibration_begin'});const begin=messages().at(-1)!;
 const frame={image:'data:image/jpeg;base64,YQ==',capturedAt:100};
 control.handleMessage({type:'camera_control_state',deviceId:OLD,label:'Phone',requestId:begin.requestId,state:{...snapshot(true,true),previewFrame:frame}});
 control=render([OLD]);expect(messages().at(-1)?.action.kind).toBe('read');
 const read=messages().at(-1)!;control.handleMessage({type:'camera_control_state',deviceId:OLD,label:'Phone',requestId:read.requestId,state:snapshot(true,true)});
 control=render([OLD]);expect(control.values[OLD].state?.previewFrame?.image).toBe(frame.image);
 vi.advanceTimersByTime(1500);expect(messages().at(-1)?.action.kind).toBe('read');
 expect(messages().filter(m=>m.action.kind==='preview')).toHaveLength(1);
});
it('replaces an old off/error snapshot with a fresh running reply and never retains a picture after camera stop',()=>{
 let control=render([OLD]);const first=messages()[0];
 control.handleMessage({type:'camera_control_state',deviceId:OLD,label:'Phone',requestId:first.requestId,state:snapshot(false),error:'Old camera problem'});
 control=render([OLD]);expect(control.values[OLD].error).toBeTruthy();
 vi.advanceTimersByTime(1500);const next=messages().at(-1)!;
 control.handleMessage({type:'camera_control_state',deviceId:OLD,label:'Phone',requestId:next.requestId,state:{...snapshot(true),previewFrame:{image:'data:image/jpeg;base64,YQ==',capturedAt:Date.now()}}});
 control=render([OLD],true,[OLD]);expect(control.values[OLD].error).toBeUndefined();expect(control.values[OLD].state?.cameraActive).toBe(true);
 const read=messages().at(-1)!;control.handleMessage({type:'camera_control_state',deviceId:OLD,label:'Phone',requestId:read.requestId,state:snapshot(false)});
 control=render([OLD],true,[OLD]);expect(control.values[OLD].state?.previewFrame).toBeUndefined();
});
