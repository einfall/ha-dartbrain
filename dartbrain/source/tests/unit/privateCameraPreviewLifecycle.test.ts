import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { usePrivateCameraPreview } from '../../src/client/hooks/usePrivateCameraPreview';

// Preserve hook slots while demand changes; callbacks and timers use the production hook.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as Array<{ value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }> }));
vi.mock('react', () => {
  const slot = () => hooks.slots[hooks.cursor++] ?? (hooks.slots[hooks.cursor - 1] = {});
  const changed = (a: readonly unknown[] | undefined, b: readonly unknown[]) => !a || a.length !== b.length || b.some((v, i) => !Object.is(v, a[i]));
  return {
    useRef: (initial: unknown) => { const s = slot(); return s.value ??= { current: initial }; },
    useState: (initial: unknown) => { const s = slot(); if (!('value' in s)) s.value = initial;
      return [s.value, (next: unknown) => { s.value = typeof next === 'function' ? next(s.value) : next; }]; },
    useEffect: (effect: () => (() => void) | undefined, deps: readonly unknown[]) => { const s = slot(); if (changed(s.deps, deps)) { s.cleanup?.(); s.cleanup = effect() ?? undefined; s.deps = deps; } },
  };
});
class Peer {
  static instances: Peer[] = [];
  connectionState = 'new';
  ontrack?: (event: RTCTrackEvent) => void;
  onconnectionstatechange?: () => void;
  close = vi.fn();
  getStats = vi.fn(async () => new Map());
  constructor() { Peer.instances.push(this); }
}
const send = vi.fn<(message: object) => void>();
const render = (targets: string[], connected = true) => {
  hooks.cursor = 0;
  return usePrivateCameraPreview({ send, connected, targets });
};
beforeEach(() => { vi.useFakeTimers(); hooks.slots = []; hooks.cursor = 0; send.mockClear(); Peer.instances = []; vi.stubGlobal('RTCPeerConnection', Peer); });
afterEach(() => { for (const s of hooks.slots) s.cleanup?.(); expect(vi.getTimerCount()).toBe(0); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('keeps an unavailable feed and JPEG fallback when the WebRTC constructor throws, then recovers after a paced retry', async () => {
  const create = vi.fn(function () { throw new DOMException('Resource limit', 'OperationError'); });
  vi.stubGlobal('RTCPeerConnection', create);
  expect(() => render(['phone'])).not.toThrow();
  let control = render(['phone']);
  expect(control.feeds.phone).toMatchObject({ status: 'unavailable', stream: null, receivedBytes: null });
  expect(send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(8500);
  expect(create).toHaveBeenCalledOnce();
  vi.stubGlobal('RTCPeerConnection', Peer);
  await vi.advanceTimersByTimeAsync(500);
  control = render(['phone']);
  expect(Peer.instances).toHaveLength(1);
  expect(control.feeds.phone.status).toBe('connecting');
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'camera_preview_start', deviceId: 'phone' }));
});

it('does not churn state every polling tick when WebRTC is unavailable and retries immediately after selection changes', async () => {
  vi.stubGlobal('RTCPeerConnection', undefined);
  render(['phone']); const before = render(['phone']).feeds.phone;
  await vi.advanceTimersByTimeAsync(4000);
  expect(render(['phone']).feeds.phone).toBe(before);
  render([]);
  vi.stubGlobal('RTCPeerConnection', Peer);
  render(['phone']);
  expect(Peer.instances).toHaveLength(1);
});

it('deduplicates board and menu demand and closes the owned preview once when its last consumer leaves', () => {
  render(['phone', 'phone']);
  render(['phone']);
  expect(Peer.instances).toHaveLength(1);
  const stop = vi.fn();
  Peer.instances[0].ontrack?.({ track: { kind: 'video' }, streams: [{ getTracks: () => [{ stop }] }] } as unknown as RTCTrackEvent);
  render([]);
  expect(Peer.instances[0].close).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledOnce();
  expect(send.mock.calls.map(([m]) => (m as { type: string }).type)).toEqual(['camera_preview_start', 'camera_preview_stop']);
});
