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
const render = (targets: readonly string[], connected = true) => {
  hooks.cursor = 0;
  return useCameraControl(send, connected, targets);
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
