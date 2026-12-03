import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CameraControlAction, CameraControlSnapshot } from '../../src/shared/cameraControl';
import type { CameraRemoteBridge } from '../../src/client/lib/cameraRemoteBridge';
import { useRemoteCameraRuntime } from '../../src/client/hooks/useRemoteCameraRuntime';

const hooks = vi.hoisted(() => ({ cleanups: [] as Array<() => void> }));
vi.mock('react', () => ({
  useRef: (value: unknown) => ({ current: value }),
  useState: (value: unknown) => [value, vi.fn()],
  useEffect: (effect: () => (() => void) | undefined) => { const cleanup = effect(); if (cleanup) hooks.cleanups.push(cleanup); },
}));

beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() }));
afterEach(() => { for (const cleanup of hooks.cleanups.splice(0)) cleanup(); vi.unstubAllGlobals(); });

function controls() {
  const cameras = [{ deviceId: 'usb', label: 'USB' }, { deviceId: 'front', label: 'Front' }];
  const runtime = {
    camera: { active: false, label: '', settings: {} as { deviceId?: string }, zoomRange: () => null, storedZoom: () => 1 },
    modelKey: 's_960', digitalZoom: 1, lensCalibration: 0, cameraResolution: null,
  };
  const vision = {
    runtimeRef: { current: runtime }, cameras, cameraDeviceId: '',
    listCameras: vi.fn(async () => cameras),
    start: vi.fn(async (id: string) => {
      runtime.camera.active = true; runtime.camera.settings = { deviceId: id };
      runtime.camera.label = cameras.find(camera => camera.deviceId === id)!.label;
    }),
  };
  const bridge = { preview: false, register: vi.fn(), setControlPreview: vi.fn() };
  useRemoteCameraRuntime(vision as unknown as Parameters<typeof useRemoteCameraRuntime>[0], bridge as unknown as CameraRemoteBridge);
  const handle = bridge.register.mock.calls[0][0] as (action: CameraControlAction, current: () => boolean) => Promise<CameraControlSnapshot>;
  return { handle, bridge, vision, runtime };
}

it('starts exactly the explicitly selected physical input before a preview exists', async () => {
  const { handle, vision, bridge } = controls();
  const state = await handle({ kind: 'settings', patch: { cameraDeviceId: 'front' } }, () => true);
  expect(vision.listCameras).toHaveBeenCalledWith(false);
  expect(vision.start).toHaveBeenCalledExactlyOnceWith('front');
  expect(state).toMatchObject({ cameraDeviceId: 'front', cameraLabel: 'Front', cameraActive: true });
  expect(bridge.preview).toBe(false); // Choosing an input does not itself grant any media publication.
  await expect(handle({ kind: 'settings', patch: { digitalZoom: 2 } }, () => true)).rejects.toThrow(/private Livevorschau/);
});

it('rejects an unavailable input and ownership revoked during enumeration before starting anything', async () => {
  const { handle, vision } = controls();
  await expect(handle({ kind: 'settings', patch: { cameraDeviceId: 'missing' } }, () => true)).rejects.toThrow(/nicht verfügbar/);
  expect(vision.start).not.toHaveBeenCalled();
  let current = true; vision.listCameras.mockImplementationOnce(async () => { current = false; return [{ deviceId: 'usb', label: 'USB' }]; });
  await expect(handle({ kind: 'settings', patch: { cameraDeviceId: 'usb' } }, () => current)).rejects.toThrow(/Kameraverbindung hat sich geändert/);
  expect(vision.start).not.toHaveBeenCalled();
});

it('does not make the bootstrap exception apply to other settings or mixed commands', async () => {
  const { handle, vision, bridge } = controls();
  for (const action of [{ kind: 'settings', patch: { cameraDeviceId: 'usb', digitalZoom: 2 } },
    { kind: 'settings', patch: { tipThreshold: .8 } }, { kind: 'calibration_begin' }] as CameraControlAction[]) {
    await expect(handle(action, () => true)).rejects.toThrow(/private Livevorschau/);
  }
  expect(vision.start).not.toHaveBeenCalled();
  bridge.preview = true;
  await expect(handle({ kind: 'settings', patch: { digitalZoom: 2 } }, () => true)).rejects.toThrow(/Starte zuerst/);
});

it('reports failed input startup instead of claiming a working camera', async () => {
  const { handle, vision } = controls();
  vision.start.mockImplementationOnce(async () => {});
  await expect(handle({ kind: 'settings', patch: { cameraDeviceId: 'usb' } }, () => true)).rejects.toThrow(/konnte nicht gestartet werden/);
});
