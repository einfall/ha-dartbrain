import { useSyncExternalStore } from 'react';

type BooleanPreference = 'advance' | 'autoCamera' | 'effects' | 'currentPlayerFirst' | 'confirmCameraCheckout';
type EffectDisplay = 'board' | 'fullscreen';
const change = 'dartbrain-play-preferences';
const effectDisplayKey = 'dartbrain.play.effectDisplay';
const advanceSecondsKey = 'dartbrain.play.advanceSeconds';
export const DEFAULT_ADVANCE_SECONDS = 5;
export const MAX_ADVANCE_SECONDS = 60;

function validAdvanceSeconds(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= MAX_ADVANCE_SECONDS;
}

export function advanceSeconds(): number {
  try {
    const value = Number(localStorage.getItem(advanceSecondsKey));
    if (validAdvanceSeconds(value)) return value;
  } catch { /* Storage unavailable. */ }
  return DEFAULT_ADVANCE_SECONDS;
}

export function saveAdvanceSeconds(value: number): void {
  if (!validAdvanceSeconds(value)) return;
  try { localStorage.setItem(advanceSecondsKey, String(value)); } catch { return; }
  window.dispatchEvent(new Event(change));
}

export function playPreference(key: BooleanPreference): boolean {
  const defaultValue = key !== 'confirmCameraCheckout';
  try {
    const stored = localStorage.getItem('dartbrain.play.' + key);
    return stored === 'on' ? true : stored === 'off' ? false : defaultValue;
  } catch { return defaultValue; }
}

export function savePlayPreference(key: BooleanPreference, enabled: boolean): void {
  try { localStorage.setItem('dartbrain.play.' + key, enabled ? 'on' : 'off'); } catch { return; }
  window.dispatchEvent(new Event(change));
}

export function effectDisplay(): EffectDisplay {
  try { return localStorage.getItem(effectDisplayKey) === 'fullscreen' ? 'fullscreen' : 'board'; }
  catch { return 'board'; }
}

export function saveEffectDisplay(display: string): void {
  if (display !== 'board' && display !== 'fullscreen') return;
  try { localStorage.setItem(effectDisplayKey, display); } catch { return; }
  window.dispatchEvent(new Event(change));
}

function subscribe(callback: () => void) {
  window.addEventListener(change, callback);
  window.addEventListener('storage', callback);
  return () => { window.removeEventListener(change, callback); window.removeEventListener('storage', callback); };
}

export function usePlayPreference(key: BooleanPreference): boolean {
  return useSyncExternalStore(subscribe, () => playPreference(key));
}

export function useEffectDisplay(): EffectDisplay {
  return useSyncExternalStore(subscribe, effectDisplay);
}

export function useAdvanceSeconds(): number {
  return useSyncExternalStore(subscribe, advanceSeconds);
}
