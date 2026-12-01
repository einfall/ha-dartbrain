import { useSyncExternalStore } from 'react';

type BooleanPreference = 'advance' | 'autoCamera' | 'effects' | 'currentPlayerFirst';
type EffectDisplay = 'board' | 'fullscreen';
const change = 'dartbrain-play-preferences';
const effectDisplayKey = 'dartbrain.play.effectDisplay';

export function playPreference(key: BooleanPreference): boolean {
  try { return localStorage.getItem('dartbrain.play.' + key) !== 'off'; }
  catch { return true; }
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
