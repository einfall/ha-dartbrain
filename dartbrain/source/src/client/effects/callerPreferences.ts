import { useSyncExternalStore } from 'react';
import { defaultCallerSettings, parseCallerSettings, type CallerSettings } from './callerModel';
import { jsonOptions, settingsRequest } from '../components/dartbrain/settingsApi';

/** Legacy key is named only for backward-compatible backup readers; never read for playback. */
export const callerSettingsKey = 'dartbrain.play.caller';
let snapshot: CallerSettings = { ...defaultCallerSettings };
const listeners = new Set<() => void>();
let request: Promise<void> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
function publish(next: CallerSettings) {
  if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
  snapshot = next;
  for (const listener of listeners) listener();
}
export function callerSettings(): CallerSettings { return snapshot; }
export function refreshCallerSettings(): Promise<void> {
  if (request) return request;
  request = settingsRequest<CallerSettings>('/callers/settings').then(({ data }) => publish(parseCallerSettings(data)))
    .catch(() => { /* Keep the last confirmed settings during a transient disconnect. */ })
    .finally(() => { request = undefined; schedule(); });
  return request;
}
export async function saveCallerSettings(settings: CallerSettings): Promise<void> {
  const { data } = await settingsRequest<CallerSettings>('/callers/settings', jsonOptions('PUT', settings));
  publish(parseCallerSettings(data));
}
function schedule() {
  clearTimeout(timer);
  if (listeners.size && !document.hidden) timer = setTimeout(() => void refreshCallerSettings(), 5000);
}
function visible() { if (document.hidden) clearTimeout(timer); else void refreshCallerSettings(); }
export function subscribeCallerSettings(callback: () => void): () => void {
  const first = listeners.size === 0;
  listeners.add(callback);
  if (first) {
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('online', visible);
    void refreshCallerSettings();
  }
  return () => {
    listeners.delete(callback);
    if (!listeners.size) {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('online', visible);
    }
  };
}
export function useCallerSettings(): CallerSettings {
  return useSyncExternalStore(subscribeCallerSettings, callerSettings);
}
