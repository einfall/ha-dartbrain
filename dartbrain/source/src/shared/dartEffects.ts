import type { GameEventType } from './gameEvents';
import type { OnlineSound } from './onlineSounds';

export const gameEffectTypes = ['bust', 'checkout', 'leg_won', 'set_won', 'match_won'] as const satisfies readonly (GameEventType | 'checkout')[];

export interface EffectAsset {
  kind: 'asset';
  url: string;
  /** A single GIF animation cycle in milliseconds. */
  durationMs?: number;
  /** Source metadata for locally stored sounds. Playback uses url. */
  myinstants?: OnlineSound;
  voicy?: OnlineSound;
  /** Descriptive origin only; playback stays on the copied immutable local asset URL. */
  caller?: { id: string; name: string; fileId: string; fileName: string };
}

export interface GiphyAsset {
  kind: 'giphy';
  id: string;
}

export const MAX_GIPHY_SELECTION = 100;
export type GiphyVisual = GiphyAsset | { kind: 'giphy'; ids: string[] };
export type EffectVisual = EffectAsset | GiphyVisual;

export function giphyIds(visual: EffectVisual | null): readonly string[] {
  if (visual?.kind !== 'giphy') return [];
  return 'ids' in visual ? visual.ids : [visual.id];
}

export function giphySelection(ids: string[]): GiphyVisual | null {
  if (ids.length === 0) return null;
  return ids.length === 1 ? { kind: 'giphy', id: ids[0] } : { kind: 'giphy', ids };
}

export interface EffectRule {
  id: string;
  match:
    | { kind: 'field'; value: string }
    | { kind: 'fields'; value: string[] }
    | { kind: 'points'; value: number }
    | { kind: 'ring'; value: 'D' | 'T' }
    | { kind: 'game'; value: (typeof gameEffectTypes)[number] };
  enabled?: boolean;
  sound: EffectAsset | null;
  visual: EffectVisual | null;
}

export function exactEffectFields(match: EffectRule['match']): readonly string[] {
  if (match.kind === 'fields') return match.value;
  return match.kind === 'field' ? [match.value] : [];
}

export function effectTriggerKeys(match: EffectRule['match']): string[] {
  if (match.kind === 'fields') return match.value.map(field => 'field/' + field);
  return [match.kind + '/' + match.value];
}

export interface EffectSettings {
  rules: EffectRule[];
  /** GIPHY's client-side API uses a public app key for searches and playback. */
  giphyApiKey: string;
}

export function currentEffectAssetUrl(url: string): string {
  return url.replace(/^\/api\/dartcounter\/assets\//, '/api/dartbrain/assets/');
}
