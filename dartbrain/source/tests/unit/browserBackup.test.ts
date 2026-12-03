import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyBrowserBackup, parseBrowserBackup, readBrowserBackup } from '../../src/client/components/dartbrain/browserBackup';
import { MATCH_LAYOUT_STORAGE_KEY } from '../../src/client/layout/frontendLayout';
import { loadSettings, saveSettings } from '../../src/client/lib/scorerStorage';
import { defaultCallerSettings } from '../../src/client/effects/callerModel';

const store = new Map<string, string>();
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value); },
  removeItem: (key: string) => { store.delete(key); },
};
const liveLayout = {
  version: 1,
  profiles: { 'match-live': { xs: [{ i: 'scores', x: 0, y: 4, w: 4, h: 18 }] } },
  inactive: { 'match-live': { xs: [{ i: 'history', x: 0, y: 22, w: 4, h: 8 }] } },
  titleBars: { 'match-live': { xs: { scores: false, history: true } } },
};

beforeEach(() => { store.clear(); vi.stubGlobal('localStorage', storage); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('portable browser settings', () => {
  it('validates global caller snapshots but browser restore never overwrites installation settings', () => {
    const caller = { ...defaultCallerSettings, enabled: true, activeCallerId: 'russ_bray', volume: 65, everyDart: true };
    const backup = parseBrowserBackup({ ...readBrowserBackup(), caller });
    expect(backup.caller).toEqual(caller);
    applyBrowserBackup(backup);
    expect(store.has('dartbrain.play.caller')).toBe(false);
    const legacy = JSON.parse(JSON.stringify(backup)); delete legacy.caller;
    expect(parseBrowserBackup(legacy).caller).toEqual(defaultCallerSettings);
    expect(parseBrowserBackup({ ...backup, caller: { source: 'url', baseUrl: 'https://old.example/' } }).caller)
      .toEqual(defaultCallerSettings);
    for (const bad of [null, { ...caller, enabled: 'yes' }, { ...caller, volume: 101 },
      { ...caller, activeCallerId: '../../private' }, { ...caller, checkouts: 'yes' }]) {
      expect(() => parseBrowserBackup({ ...backup, caller: bad })).toThrow(/Caller/);
    }
  });
  it('round-trips confirmation counts while upgrading older backups to the recommended default', () => {
    saveSettings({ confirmationFrames: 3 });
    const backup = readBrowserBackup();
    expect(backup.scorer.confirmationFrames).toBe(3);
    saveSettings({ confirmationFrames: 1 });
    applyBrowserBackup(backup);
    expect(loadSettings().confirmationFrames).toBe(3);
    const old = JSON.parse(JSON.stringify(backup));
    delete old.scorer.confirmationFrames;
    expect(parseBrowserBackup(old).scorer.confirmationFrames).toBe(2);
    for (const value of [0, 4, 1.5, '2']) {
      expect(() => parseBrowserBackup({ ...backup, scorer: { ...backup.scorer, confirmationFrames: value } })).toThrow(/confirmationFrames/);
    }
  });
  it('round-trips appearance, both media preferences, dormant cards and scorer settings on a different device', () => {
    store.set(MATCH_LAYOUT_STORAGE_KEY, JSON.stringify(liveLayout));
    store.set('dartbrain_frontend_zoom_v1', '135');
    store.set('dartbrain_scorer_color_scheme_v1', 'light');
    store.set('dartbrain_media', '0');
    store.set('dartbrain_straighten_video', '1');
    saveSettings({ model: 's_1280', boardThreshold: 0.9, media: 'stills', standbyAfterMinutes: 80,
      profilesByCamera: { 'Source USB': { model: 's_1280', boardThreshold: .8, tipThreshold: .6, periodicBoardChecks: true } },
      lensByCamera: { source: 42 }, camera: 'Source USB', deviceName: 'Source scorer', forceCpuInference: true });
    store.set('dartbrain_scorer_device', 'source secret');
    store.set('dartbrain_devices', 'source pairings');
    const backup = readBrowserBackup();
    const serialized = JSON.stringify(backup);
    expect(serialized).not.toMatch(/Source USB|Source scorer|source secret|source pairings|forceCpu|didOnboard|token|deviceId|lensByCamera/i);
    expect(backup.layout).toEqual(liveLayout);
    expect(backup.appearance.frontend.zoom).toBe(135);
    expect(backup.appearance.scorer.scheme).toBe('light');
    expect(backup.media).toEqual({ enabled: false, straightenVideo: true });

    store.clear();
    store.set('dartbrain_scorer_device', 'destination secret');
    store.set('dartbrain_devices', 'destination pairings');
    saveSettings({ camera: 'Destination USB', deviceName: 'Garage', zoomByCamera: { target: 4 },
      lensByCamera: { target: 12 }, profilesByCamera: { target: { model: 's_960', boardThreshold: .4, tipThreshold: .3, periodicBoardChecks: false } }, forceCpuMotion: true, didOnboard: true });
    const imported = JSON.parse(serialized);
    Object.assign(imported.scorer, { token: 'ignore', camera: 'Wrong', didOnboard: false, forceCpuMotion: false });
    Object.assign(imported, { arbitraryStorageKey: 'ignore' });
    applyBrowserBackup(parseBrowserBackup(imported));
    expect(readBrowserBackup()).toEqual(backup);
    expect(loadSettings()).toMatchObject({ camera: 'Destination USB', deviceName: 'Garage', zoomByCamera: { target: 4 },
      lensByCamera: { target: 12 }, profilesByCamera: { target: { model: 's_960', boardThreshold: .4, tipThreshold: .3, periodicBoardChecks: false } }, forceCpuMotion: true, didOnboard: true, model: 's_1280', media: 'stills' });
    expect(loadSettings()).not.toHaveProperty('token');
    expect(store.get('dartbrain_scorer_device')).toBe('destination secret');
    expect(store.get('dartbrain_devices')).toBe('destination pairings');
    expect(store.has('arbitraryStorageKey')).toBe(false);
  });

  it('only retains known layout cards, geometry and title bar visibility', () => {
    const backup = readBrowserBackup();
    const layout = {
      version: 1, profiles: { 'match-live': { lg: [
        { i: 'board', x: 0, y: 0, w: 6, h: 20, secret: 'ignored' },
        { i: 'removed-card', x: 0, y: 0, w: 6, h: 6 },
      ] } }, titleBars: { 'match-live': { lg: { board: true, another: 'ignored' } } },
    };
    expect(parseBrowserBackup({ ...backup, layout }).layout).toEqual({ version: 1,
      profiles: { 'match-live': { lg: [{ i: 'board', x: 0, y: 0, w: 6, h: 20 }] } },
      titleBars: { 'match-live': { lg: { board: true } } },
    });
  });

  it('validates imported values before making any changes', () => {
    store.set('dartbrain_frontend_zoom_v1', '90');
    const backup = readBrowserBackup();
    for (const bad of [null, {}, { ...backup, version: 2 }, { ...backup, media: { enabled: '0' } },
      { ...backup, appearance: { ...backup.appearance, frontend: { zoom: 82, scheme: 'dark' } } },
      { ...backup, scorer: { ...backup.scorer, model: '/custom.tflite' } },
      { ...backup, scorer: { ...backup.scorer, tipThreshold: Infinity } },
      { ...backup, scorer: { ...backup.scorer, cameraOffAfterMinutes: 0 } },
      { ...backup, layout: { version: 1, profiles: { 'match-live': { lg: 'x' } } } },
      { ...backup, layout: { version: 1, profiles: { 'match-live': { lg: [{ i: 'scores', x: 0, y: 6, w: 0, h: 15 }] } } } },
    ]) expect(() => parseBrowserBackup(bad)).toThrow('Ungültige Geräteeinstellung');
    expect([...store]).toEqual([['dartbrain_frontend_zoom_v1', '90']]);
  });

  it('resets a destination layout for an archive with default layouts and rolls back quota failures', () => {
    const backup = readBrowserBackup();
    store.set(MATCH_LAYOUT_STORAGE_KEY, JSON.stringify(liveLayout));
    store.set('dartbrain_media', '0');
    const previously = new Map(store);
    const write = storage.setItem;
    vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      if (key === 'dartbrain_scorer_settings') throw new Error('quota');
      write(key, value);
    });
    expect(() => applyBrowserBackup(backup)).toThrow('quota');
    expect(store).toEqual(previously);
    vi.restoreAllMocks();
    applyBrowserBackup(backup);
    expect(store.has(MATCH_LAYOUT_STORAGE_KEY)).toBe(false);
  });
});
