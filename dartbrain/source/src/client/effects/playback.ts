import { cameraDiagnostic } from '../lib/cameraDiagnostics';
import type { EffectAsset, EffectRule, GiphyAsset } from '../../shared/dartEffects';
import { exactEffectFields } from '../../shared/dartEffects';
import { inspectGif, singlePlayGif } from '../../shared/gif';
import { parseLabel } from '../../shared/scoring';

export const effectEvents = new EventTarget();
export const effectRefresh = 'refresh';
export const effectAudioState = 'audio-state';

export function refreshEffectSettings(): void {
  effectEvents.dispatchEvent(new Event(effectRefresh));
}

export function matchEffect(rules: readonly EffectRule[], label: string, points: number, random = Math.random): EffectRule | undefined {
  const multiplier = parseLabel(label).mult;
  const fields = rules.filter(rule => rule.enabled !== false && exactEffectFields(rule.match).includes(label));
  const pointRules = rules.filter(rule => rule.enabled !== false && rule.match.kind === 'points' && rule.match.value === points);
  const rings = rules.filter(rule => rule.enabled !== false && rule.match.kind === 'ring' && (rule.match.value === 'D' ? 2 : 3) === multiplier);
  const candidates = fields.length ? fields : pointRules.length ? pointRules : rings;
  return candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))];
}

/** A celebration chooses one matching rule; a rule with several GIFs separately chooses one visual. */
export function gameEffect(rules: readonly EffectRule[], triggers: readonly string[], random = Math.random): EffectRule | undefined {
  const priority = triggers.find(trigger => trigger === 'checkout' || trigger === 'bust');
  const candidates = rules.filter(rule => rule.enabled !== false && rule.match.kind === 'game' && (priority ? rule.match.value === priority : triggers.includes(rule.match.value)));
  return candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))];
}

export function chooseEffectVisual(visual: EffectRule['visual'], random = Math.random): EffectAsset | GiphyAsset | null {
  if (visual?.kind !== 'giphy' || 'id' in visual) return visual;
  const id = visual.ids[Math.floor(random() * visual.ids.length)];
  return id ? { kind: 'giphy', id } : null;
}

export function effectVolume(): number {
  try { return Math.min(100, Math.max(0, Number(localStorage.getItem('dartbrain.effectVolume') ?? 100))) || 0; }
  catch { return 100; }
}

export function saveEffectVolume(volume: number): void {
  try { localStorage.setItem('dartbrain.effectVolume', String(volume)); } catch { /* Optional. */ }
  effectEvents.dispatchEvent(new Event(effectAudioState));
}

let audioContext: AudioContext | undefined;
let lastSound: { url: string; buffer: AudioBuffer } | undefined;

export function effectSoundEnabled(): boolean {
  return audioContext?.state === 'running';
}

export function playBoardReadySound(): boolean {
  if (!audioContext || audioContext.state !== 'running') return false;
  const context = audioContext;
  const now = context.currentTime;
  for (const [frequency, offset] of [[660, 0], [990, 0.045]]) {
    const tone = context.createOscillator();
    const gain = context.createGain();
    const start = now + offset;
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.075 * effectVolume() / 100), start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.065);
    tone.connect(gain).connect(context.destination);
    tone.onended = () => { tone.disconnect(); gain.disconnect(); };
    tone.start(start);
    tone.stop(start + 0.07);
  }
  return true;
}

export async function unlockEffectSound(): Promise<boolean> {
  try {
    // WebKit can otherwise classify Web Audio as ambient and obey the silent switch.
    try { const session = (navigator as Navigator & {audioSession?: {type: string}}).audioSession; if (session) session.type = 'playback'; } catch { /* Optional browser API. */ }
    if (!audioContext || audioContext.state === 'closed') {
      const Audio = globalThis.AudioContext ?? (globalThis as typeof globalThis & {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
      if (!Audio) return false;
      audioContext = new Audio();
      audioContext.onstatechange = () => {
        cameraDiagnostic('effects.audio', {phase:'state',audioState:audioContext?.state,volume:effectVolume()});
        effectEvents.dispatchEvent(new Event(effectAudioState));
      };
    }
    if (audioContext.state !== 'running') {
      const resumed = audioContext.resume();
      const pulse = audioContext.createBufferSource();
      pulse.buffer = audioContext.createBuffer(1, 1, audioContext.sampleRate);
      pulse.connect(audioContext.destination);
      pulse.onended = () => pulse.disconnect();
      pulse.start();
      // A backgrounded or audio-interrupted tab can leave resume() pending until the user
      // returns. Keep a visual-only preview and the following effects available in that case.
      const guard = new AbortController();
      try {
        await Promise.race([resumed, delay(1500, guard.signal)]);
      } finally {
        guard.abort();
      }
    }
    cameraDiagnostic('effects.audio', {phase:'unlock',audioState:audioContext.state,volume:effectVolume()});
    return effectSoundEnabled();
  } catch {
    cameraDiagnostic('effects.audio', {phase:'error',reason:'unlock-failed',volume:effectVolume()});
    return false;
  }
}

async function fetchBytes(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('Media unavailable');
  return response.arrayBuffer();
}

async function prepareSound(asset: EffectAsset, signal: AbortSignal): Promise<AudioBuffer | null> {
  if (!audioContext) { cameraDiagnostic('effects.audio',{phase:'skipped',reason:'not-activated',volume:effectVolume()}); return null; }
  if (lastSound?.url === asset.url) return lastSound.buffer;
  const buffer = await audioContext.decodeAudioData(await fetchBytes(asset.url, signal));
  signal.throwIfAborted();
  if (buffer.length * buffer.numberOfChannels * 4 <= 32 * 1024 * 1024) lastSound = { url: asset.url, buffer };
  return buffer;
}

interface Visual {
  url: string;
  originalUrl?: string;
  durationMs?: number;
  revoke?: () => void;
  credit?: string;
  giphy?: boolean;
}

interface GiphyRendition {
  url?: string;
  mp4?: string;
}

export interface GiphyGif {
  id: string;
  title?: string;
  username?: string;
  user?: { display_name?: string };
  source?: string;
  source_tld?: string;
  images?: Partial<Record<'original' | 'downsized_small' | 'fixed_height' | 'fixed_width' | 'fixed_height_small_still' | 'original_still', GiphyRendition>>;
}

async function readSavedGiphyGif(id: string, signal: AbortSignal): Promise<GiphyGif> {
  if (!/^[a-z0-9]{1,100}$/i.test(id)) throw new Error('Ungültige GIPHY-ID.');
  const response = await fetch('/api/dartbrain/giphy/' + id, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('Das GIPHY-GIF ist gerade nicht verfügbar. Bitte später erneut versuchen.');
  const metadata = await response.json() as { title: string; credit: string; url: string };
  return { id, title: metadata.title, username: metadata.credit,
    images: { original: { url: metadata.url }, original_still: { url: metadata.url } } };
}

async function readGiphy<T>(endpoint: URL, key: string, signal: AbortSignal): Promise<T> {
  if (!key) throw new Error('GIPHY key missing');
  endpoint.searchParams.set('api_key', key);
  const response = await fetch(endpoint, { signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('GIPHY unavailable');
  return (await response.json()).data;
}

export async function readGiphyGif(id: string, key: string, signal: AbortSignal): Promise<GiphyGif> {
  if (key) {
    try {
      return await readGiphy(new URL('https://api.giphy.com/v1/gifs/' + encodeURIComponent(id)), key,
        AbortSignal.any([signal, AbortSignal.timeout(1500)]));
    } catch { signal.throwIfAborted(); }
  }
  return readSavedGiphyGif(id, signal);
}


async function prepareVisual(asset: EffectAsset | GiphyAsset, key: string, signal: AbortSignal): Promise<Visual> {
  if (asset.kind === 'asset') {
    if (asset.durationMs === undefined) return { url: asset.url };
    // A new object URL restarts the GIF on every throw, even for adjacent identical hits.
    const body = await fetchBytes(asset.url, signal);
    signal.throwIfAborted();
    const url = URL.createObjectURL(new Blob([singlePlayGif(new Uint8Array(body))], { type: 'image/gif' }));
    return { url, durationMs: asset.durationMs, revoke: () => URL.revokeObjectURL(url) };
  }
  const data = await readGiphyGif(asset.id, key, signal);
  const variants = data?.images;
  const credit: string = data?.user?.display_name || data?.username || data?.source_tld || data?.source || '';
  const mp4 = variants?.original?.mp4 || variants?.downsized_small?.mp4 || variants?.fixed_height?.mp4 || variants?.fixed_width?.mp4;
  if (mp4) return { url: mp4, giphy: true, credit };
  const url = variants?.original?.url;
  if (!url) throw new Error('GIF unavailable');
  // Read timing transiently. Both API mode and public oEmbed keep the media on GIPHY.
  const bytes=new Uint8Array(await fetchBytes(url,signal));
  const { durationMs }=inspectGif(bytes);
  const once=URL.createObjectURL(new Blob([singlePlayGif(bytes)],{type:'image/gif'}));
  return {url:once,originalUrl:url,durationMs,giphy:true,credit,revoke:()=>URL.revokeObjectURL(once)};
}

// Set listeners before setting src or calling play. Cleanup also runs on navigation, load error
// and a stalled connection so a broken medium cannot strand subsequent hits in the queue.
function waitFor(target: EventTarget, event: string, signal: AbortSignal, timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    let timeout: ReturnType<typeof setTimeout>;
    const done = (ok: boolean) => {
      clearTimeout(timeout);
      target.removeEventListener(event, success);
      target.removeEventListener('error', fail);
      signal.removeEventListener('abort', fail);
      resolve(ok);
    };
    const success = () => done(true);
    const fail = () => done(false);
    if (signal.aborted) return resolve(false);
    target.addEventListener(event, success);
    target.addEventListener('error', fail);
    signal.addEventListener('abort', fail, { once: true });
    timeout = setTimeout(fail, timeoutMs);
  });
}

function delay(duration: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, duration);
    signal.addEventListener('abort', finish, { once: true });
  });
}

function playSound(buffer: AudioBuffer | null, signal: AbortSignal): Promise<unknown> {
  if (!buffer || !audioContext || !effectSoundEnabled() || signal.aborted) {
    if (!signal.aborted) cameraDiagnostic('effects.audio',{phase:'skipped',reason:!buffer?'no-decoded-sound':'browser-blocked',audioState:audioContext?.state,volume:effectVolume()});
    return Promise.resolve();
  }
  const source = audioContext.createBufferSource();
  source.buffer = buffer;
  const gain = audioContext.createGain();
  gain.gain.value = effectVolume() / 100;
  source.connect(gain).connect(audioContext.destination);
  const finished = waitFor(source, 'ended', signal, buffer.duration * 1000 + 2000);
  source.start();
  cameraDiagnostic('effects.audio',{phase:'started',audioState:audioContext.state,volume:effectVolume()});
  return finished.finally(() => { source.stop(); source.disconnect(); gain.disconnect(); });
}

interface PreparedVisual {
  start(signal: AbortSignal): Promise<unknown>;
  dispose(): void;
}

async function prepareDisplay(host: HTMLElement, visual: Visual, signal: AbortSignal, placement: EffectPlacement): Promise<PreparedVisual | null> {
  const video = visual.durationMs === undefined ? document.createElement('video') : null;
  const image = video ? null : new Image();
  const media = video ?? image!;
  const layer = document.createElement('div');
  layer.className = 'dart-effect-' + placement;
  layer.setAttribute('aria-hidden', 'true');
  media.dataset.source=visual.originalUrl??visual.url;
  layer.append(media);
  if (visual.giphy) {
    media.crossOrigin = 'anonymous';
    const attribution = document.createElement('div');
    attribution.className = 'dart-effect-credit';
    const logo = new Image();
    logo.src = '/images/powered-by-giphy.png';
    logo.alt = 'Powered by GIPHY';
    attribution.append(logo, document.createTextNode(visual.credit || ''));
    layer.append(attribution);
  }
  if (video) {
    video.preload = 'metadata';
    video.playsInline = true;
    video.muted = true;
    video.loop = false;
  }
  const disposed = new AbortController();
  const dispose = () => {
    disposed.abort();
    layer.remove();
    if (video) { video.pause(); video.removeAttribute('src'); video.load(); }
    visual.revoke?.();
  };
  const ready = waitFor(media, video ? 'loadedmetadata' : 'load', signal, 6000);
  media.src = visual.url;
  if (video) video.load();
  if (!await ready) { dispose(); return null; }
  return {
    dispose,
    async start(playbackSignal) {
      const playing = AbortSignal.any([playbackSignal, disposed.signal]);
      if (playing.aborted) return;
      host.append(layer);
      layer.dataset.testid = layer.className;
      try {
        if (video) {
          const duration = Number.isFinite(video.duration) ? video.duration * 1000 : 60000;
          const finished = waitFor(video, 'ended', playing, duration + 6000);
          // Do not wait for play() before the caller starts audio. iPad may resolve it a frame later.
          await Promise.race([finished, video.play().then(() => finished, () => false)]);
        } else {
          await delay(visual.durationMs!, playing);
        }
      } finally {
        // Keep the final image/video frame until playEffect disposes after the audio tail.
      }
    },
  };
}

type EffectPlacement = 'inline' | 'board' | 'overlay';

export async function playEffect(host: HTMLElement, rule: EffectRule, key: string, signal: AbortSignal, placement: EffectPlacement = 'overlay'): Promise<void> {
  if (signal.aborted) return;
  if (rule.sound && audioContext && !effectSoundEnabled()) await unlockEffectSound();
  if (signal.aborted) return;
  const loading = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
  const chosenVisual = chooseEffectVisual(rule.visual);
  // Do not keep a ready local sound waiting through a long GIPHY outage.
  const imageLoading = chosenVisual?.kind === 'giphy' && rule.sound
    ? AbortSignal.any([loading, AbortSignal.timeout(2500)]) : loading;
  const [sound, source] = await Promise.all([
    rule.sound ? prepareSound(rule.sound, loading).catch(() => { cameraDiagnostic('effects.audio',{phase:'error',reason:'sound-load-or-decode',volume:effectVolume()}); return null; }) : null,
    chosenVisual ? prepareVisual(chosenVisual, key, imageLoading).catch(() => null) : null,
  ]);
  if (signal.aborted) { source?.revoke?.(); return; }
  // Arm the image after the sound has decoded so a GIF starts from its first frame.
  const visual = source ? await prepareDisplay(host, source, imageLoading, placement).catch(() => null) : null;
  if (signal.aborted) { visual?.dispose(); return; }
  try {
    await Promise.all([visual?.start(signal), playSound(sound, signal)]);
  } finally {
    visual?.dispose();
  }
}
