import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadSettings, resetSettings, saveSettings, saveSettingsForCamera, settingsForCamera, setLensForCamera, setZoomForCamera } from '../../src/client/lib/scorerStorage';

const entries = new Map<string, string>();
beforeEach(() => {
  entries.clear();
  vi.stubGlobal('localStorage', { getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value), removeItem: (key: string) => entries.delete(key) });
});
afterEach(() => vi.unstubAllGlobals());

it('keeps legacy device defaults while restoring separate physical camera recognition profiles', () => {
  saveSettings({ model: 's_960', boardThreshold: .65, tipThreshold: .4, periodicBoardChecks: true,
    deviceName: 'iPad', media: 'disabled', digitalZoomByCamera: { USB: 1.5 } });
  const initial = loadSettings();
  expect(settingsForCamera(initial, 'USB')).toMatchObject({ boardThreshold: .65, tipThreshold: .4, periodicBoardChecks: true });
  saveSettingsForCamera('USB', { model: 's_1280', boardThreshold: .8, periodicBoardChecks: false });
  saveSettingsForCamera('Rear', { tipThreshold: .75 });
  expect(loadSettings()).toMatchObject({ model: 's_960', boardThreshold: .65, tipThreshold: .4, periodicBoardChecks: true });
  expect(settingsForCamera(loadSettings(), 'USB')).toMatchObject({ model: 's_1280', boardThreshold: .8,
    tipThreshold: .4, periodicBoardChecks: false, deviceName: 'iPad', media: 'disabled', digitalZoomByCamera: { USB: 1.5 } });
  expect(settingsForCamera(loadSettings(), 'Rear')).toMatchObject({ model: 's_960', boardThreshold: .65,
    tipThreshold: .75, periodicBoardChecks: true });
  expect(settingsForCamera(loadSettings(), 'New camera')).toMatchObject({ model: 's_960', boardThreshold: .65,
    tipThreshold: .4, periodicBoardChecks: true });
  setLensForCamera('USB', 30); setZoomForCamera('USB', 2);
  expect(settingsForCamera(loadSettings(), 'USB')).toMatchObject({ model: 's_1280', lensByCamera: { USB: 30 }, zoomByCamera: { USB: 2 } });
});

it('updating one field preserves other values of the selected camera without contaminating its neighbour', () => {
  saveSettingsForCamera('A', { model: 's_1280', boardThreshold: .8 });
  saveSettingsForCamera('B', { model: 's_960', boardThreshold: .3 });
  saveSettingsForCamera('A', { tipThreshold: .9 });
  expect(settingsForCamera(loadSettings(), 'A')).toMatchObject({ model: 's_1280', boardThreshold: .8, tipThreshold: .9 });
  expect(settingsForCamera(loadSettings(), 'B')).toMatchObject({ model: 's_960', boardThreshold: .3 });
  expect(settingsForCamera(loadSettings(), 'B').tipThreshold).not.toBe(.9);
});

it('ignores malformed local profiles and handles camera labels that equal object property names', () => {
  const saved = loadSettings();
  const profiles = JSON.parse('{"__proto__":{"model":"s_1280","boardThreshold":0.8,"tipThreshold":0.7,"periodicBoardChecks":true},"bad":{"model":"unknown","boardThreshold":2,"tipThreshold":null}}');
  entries.set('dartbrain_scorer_settings', JSON.stringify({ ...saved, profilesByCamera: profiles }));
  expect(settingsForCamera(loadSettings(), '__proto__')).toMatchObject({ model: 's_1280', boardThreshold: .8 });
  expect(Object.hasOwn(loadSettings().profilesByCamera, 'bad')).toBe(false);
  expect(settingsForCamera(loadSettings(), 'toString').model).toBe(saved.model);
  saveSettingsForCamera('__proto__', { tipThreshold: .6 });
  expect(settingsForCamera(loadSettings(), '__proto__').tipThreshold).toBe(.6);
  expect({}).not.toHaveProperty('boardThreshold');
});

it('resets camera profiles with camera calibration but retains device sharing and identity preferences', () => {
  saveSettings({ deviceName: 'Phone', media: 'disabled', periodicBoardChecks: true });
  saveSettingsForCamera('A', { model: 's_1280', boardThreshold: .9, periodicBoardChecks: false });
  setLensForCamera('A', 25);
  expect(resetSettings()).toMatchObject({ profilesByCamera: {}, lensByCamera: {}, deviceName: 'Phone', media: 'disabled', periodicBoardChecks: true });
});

it('migrates existing cameras to two confirmations and remembers an explicit fast setting per camera', () => {
  entries.set('dartbrain_scorer_settings', JSON.stringify({ tipThreshold: .8, profilesByCamera: {
    USB: { model: 's_960', boardThreshold: .85, tipThreshold: .8, periodicBoardChecks: false },
  } }));
  expect(loadSettings().confirmationFrames).toBe(2);
  expect(settingsForCamera(loadSettings(), 'USB').confirmationFrames).toBe(2);
  saveSettingsForCamera('USB', { confirmationFrames: 1 });
  saveSettingsForCamera('Phone', { confirmationFrames: 3, tipThreshold: .75 });
  expect(settingsForCamera(loadSettings(), 'USB')).toMatchObject({ confirmationFrames: 1, tipThreshold: .8 });
  expect(settingsForCamera(loadSettings(), 'Phone')).toMatchObject({ confirmationFrames: 3, tipThreshold: .75 });
  expect(settingsForCamera(loadSettings(), 'New camera').confirmationFrames).toBe(2);
});

it('rejects malformed saved confirmation counts without discarding valid calibration settings', () => {
  for (const value of [0, 4, 1.5, '1', null]) {
    entries.set('dartbrain_scorer_settings', JSON.stringify({ confirmationFrames: value, profilesByCamera: {
      USB: { model: 's_1280', boardThreshold: .9, tipThreshold: .7, periodicBoardChecks: true, confirmationFrames: value },
    } }));
    expect(loadSettings().confirmationFrames).toBe(2);
    expect(settingsForCamera(loadSettings(), 'USB')).toMatchObject({ model: 's_1280', tipThreshold: .7, confirmationFrames: 2 });
  }
});
