import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PointerEvent } from 'react';
import { boundedCameraZoom, useCameraPinchZoom } from '../../src/client/hooks/useCameraPinchZoom';

// Lifecycle harness preserves refs/effect slots while actual camera settings replies arrive.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as Array<{ value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }> }));
vi.mock('react', () => {
  const slot = () => hooks.slots[hooks.cursor++] ?? (hooks.slots[hooks.cursor - 1] = {});
  const changed = (previous: readonly unknown[] | undefined, next: readonly unknown[]) => !previous || previous.length !== next.length || next.some((value, i) => !Object.is(value, previous[i]));
  return {
    useRef: (initial: unknown) => { const current = slot(); return current.value ??= { current: initial }; },
    useState: (initial: unknown) => { const current = slot(); if (!('value' in current)) current.value = initial;
      return [current.value, (next: unknown) => { current.value = typeof next === 'function' ? next(current.value) : next; }]; },
    useCallback: (callback: unknown, deps: readonly unknown[]) => { const current = slot(); if (changed(current.deps, deps)) { current.value = callback; current.deps = deps; } return current.value; },
    useEffect: (effect: () => (() => void) | undefined, deps: readonly unknown[]) => { const current = slot(); if (changed(current.deps, deps)) { current.cleanup?.(); current.cleanup = effect() ?? undefined; current.deps = deps; } },
  };
});
const range = { min: 1, max: 3, step: 0.1 };
const onChange = vi.fn<(value: number) => void>();
const event = (id: number, x: number, type = 'touch') => ({ pointerId: id, clientX: x, clientY: 0, pointerType: type,
  currentTarget: { setPointerCapture: vi.fn() }, preventDefault: vi.fn() }) as unknown as PointerEvent<HTMLDivElement>;
const render = (overrides: Partial<Parameters<typeof useCameraPinchZoom>[0]> = {}) => {
  hooks.cursor = 0;
  return useCameraPinchZoom({ cameraKey: 'usb', enabled: true, busy: false, value: 1, range, onChange, ...overrides });
};
function pinch(control: ReturnType<typeof render>) {
  control.handlers.onPointerDown(event(1, 0)); control.handlers.onPointerDown(event(2, 100));
}
beforeEach(() => { vi.useFakeTimers(); hooks.slots = []; hooks.cursor = 0; onChange.mockClear(); });
afterEach(() => { for (const slot of hooks.slots) slot.cleanup?.(); expect(vi.getTimerCount()).toBe(0); vi.useRealTimers(); });

describe('camera preview pinch zoom', () => {
  it('uses the camera step and caps instead of arbitrary CSS magnification', () => {
    expect(boundedCameraZoom(1.24, range)).toBe(1.2);
    expect(boundedCameraZoom(10, range)).toBe(3);
    expect(boundedCameraZoom(0.1, range)).toBe(1);
  });
  it('allows single-touch page scrolling and ignores mouse drags', () => {
    const control = render(); const single = event(1, 150);
    control.handlers.onPointerDown(event(1, 0)); control.handlers.onPointerMove(single);
    expect(single.preventDefault).not.toHaveBeenCalled();
    control.handlers.onPointerDown(event(2, 100, 'mouse')); control.handlers.onPointerMove(event(2, 200, 'mouse'));
    vi.advanceTimersByTime(200); expect(onChange).not.toHaveBeenCalled();
  });
  it('changes camera zoom during a pinch and keeps only the newest waiting update', () => {
    let control = render(); pinch(control);
    control.handlers.onPointerMove(event(2, 130)); vi.advanceTimersByTime(100);
    expect(onChange.mock.calls).toEqual([[1.3]]);
    control = render({ busy: true });
    for (const x of [140, 150, 180, 200]) control.handlers.onPointerMove(event(2, x));
    vi.advanceTimersByTime(1000); expect(onChange).toHaveBeenCalledOnce();
    control = render({ busy: false, value: 1.3 });
    expect(onChange.mock.calls).toEqual([[1.3], [2]]);
    control.handlers.onPointerUp(event(2, 200));
    control = render({ busy: true, value: 1.3 });
    control = render({ busy: false, value: 2 });
    expect(control.value).toBe(2);
  });
  it('commits the final pinch value when fingers lift before the throttle', () => {
    const control = render(); pinch(control); control.handlers.onPointerMove(event(2, 150));
    control.handlers.onPointerUp(event(1, 0));
    expect(onChange.mock.calls).toEqual([[1.5]]);
  });
  it.each([{ cameraKey: 'phone' }, { enabled: false }])('drops unsent values on camera change or calibration: %j', change => {
    let control = render(); pinch(control); control.handlers.onPointerMove(event(2, 200));
    control = render(change); vi.advanceTimersByTime(200);
    expect(onChange).not.toHaveBeenCalled(); expect(control.handlers).toBeDefined();
  });
  it('drops an unfinished gesture when the browser cancels pointer capture', () => {
    const control = render(); pinch(control); control.handlers.onPointerMove(event(2, 200));
    control.handlers.onPointerCancel(event(1, 0)); vi.advanceTimersByTime(200);
    expect(onChange).not.toHaveBeenCalled();
  });
  it('never sends hardware zoom when the camera exposes no range', () => {
    const control = render({ enabled: false, range: null }); pinch(control);
    control.handlers.onPointerMove(event(2, 200)); control.handlers.onPointerUp(event(2, 200));
    vi.advanceTimersByTime(200); expect(onChange).not.toHaveBeenCalled();
  });
});
