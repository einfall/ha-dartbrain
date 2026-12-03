import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallerFile, CallerManifest, CallerLibraryEntry } from '../../src/shared/callerLibrary';
import { createHash } from 'node:crypto';
import { defaultCallerSettings } from '../../src/shared/callerSettings';
const cache = vi.hoisted(() => ({ manifests: new Map<string, CallerManifest>(), pending: new Map<string, Promise<CallerManifest>>(), get: vi.fn(), unlock: vi.fn(async () => true) }));
vi.mock('../../src/client/hooks/useCallerLibrary', () => ({ getCallerManifest: (id: string, revision: string) => {
  cache.get(id, revision); if (cache.pending.has(id)) return cache.pending.get(id)!; const result = cache.manifests.get(id);
  return result ? Promise.resolve(result) : Promise.reject(new Error('Offline/missing'));
} }));
class TestAudio extends EventTarget {
  static calls: { url: string; volume: number }[] = [];
  static available = new Set<string>(); static active = 0; static maxActive = 0;
  static constructed = 0;
  src = ''; volume = 0; preload = ''; playing = false;
  timer?: ReturnType<typeof setTimeout>;
  constructor() { super(); TestAudio.constructed++; }
  setAttribute() {}
  removeAttribute() { this.src = ''; }
  pause() { clearTimeout(this.timer); if (this.playing) { this.playing = false; TestAudio.active--; } }
  load() {}
  async play() {
    if (this.src.startsWith('data:')) return;
    TestAudio.calls.push({ url: this.src, volume: this.volume }); this.playing = true;
    TestAudio.maxActive = Math.max(TestAudio.maxActive, ++TestAudio.active);
    const available = TestAudio.available.has(this.src);
    this.timer = setTimeout(() => this.dispatchEvent(new Event(available ? 'ended' : 'error')), 5);
  }
}
vi.mock('../../src/client/effects/playback', () => ({ unlockEffectSound: cache.unlock,
  playLocalSound: (url: string, volume: number, signal: AbortSignal) => {
    if (signal.aborted) return Promise.resolve('aborted');
    const audio = new TestAudio(); audio.src = url; audio.volume = volume / 100;
    return new Promise(resolve => {
      const finish = (result: string) => { audio.pause(); signal.removeEventListener('abort', abort); resolve(result); };
      const abort = () => finish('aborted'); signal.addEventListener('abort', abort, { once: true });
      audio.addEventListener('ended', () => finish('played'), { once: true });
      audio.addEventListener('error', () => finish('unavailable'), { once: true }); void audio.play();
    });
  },
}));
const file = (id: string, pack = 'test'): CallerFile => {
  const checksum = createHash('sha256').update(id).digest('hex');
  return { id: checksum + '.wav', name: id + '.wav', url: `/api/dartbrain/callers/${pack}/files/${checksum}.wav`, bytes: 32, sha256: checksum, mime: 'audio/wav' };
};
function install(id = 'test', triggers: Record<string, string[]> = { '180': ['180'], gameshot: ['gameshot'] }): CallerLibraryEntry {
  const files = [...new Set(Object.values(triggers).flat())].map(name => file(name, id));
  const manifest: CallerManifest = { version: 1, id, name: id, revision: 'r1', installedAt: 1, files, triggers: Object.fromEntries(Object.entries(triggers).map(([trigger, ids]) => [trigger, ids.map(name => file(name, id).id)])) };
  cache.manifests.set(id, manifest); files.forEach(file => TestAudio.available.add(file.url));
  return { source: { id, name: id, type: 'url', baseUrl: 'https://download-only.example/' },
    manifest: { version: 1, id, name: id, revision: 'r1', installedAt: 1, fileCount: files.length, totalBytes: files.length * 32 }, job: null };
}
const settings = { ...defaultCallerSettings, enabled: true, activeCallerId: 'test' };
beforeEach(() => {
  vi.resetModules(); vi.useFakeTimers(); TestAudio.calls = []; TestAudio.available = new Set(); TestAudio.active = 0; TestAudio.maxActive = 0; TestAudio.constructed = 0;
  cache.manifests.clear(); cache.pending.clear(); cache.get.mockClear(); cache.unlock.mockClear();
  vi.stubGlobal('Audio', TestAudio); vi.stubGlobal('speechSynthesis', { speak: vi.fn(() => { throw new Error('Remote/device speech is forbidden'); }) });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('No external network'); }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
describe('local-only caller playback', () => {
  it('releases the audio lane when a stalled shared manifest wait is cancelled and ignores its late result', async () => {
    const playback = await import('../../src/client/effects/callerPlayback');
    const { queueAudio } = await import('../../src/client/effects/audioQueue');
    const library = [install()];
    let release!: (manifest: CallerManifest) => void;
    cache.pending.set('test', new Promise(resolve => { release = resolve; }));
    const abort = new AbortController();
    const stalled = playback.playCaller({ key: 'stalled', text: '180', files: ['180'] }, settings, abort.signal, library);
    await vi.advanceTimersByTimeAsync(0);
    expect(cache.get).toHaveBeenCalledOnce();
    abort.abort();
    const next = vi.fn(async () => 'next effect');
    const following = queueAudio(next, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(await stalled).toEqual({ fallback: false, result: 'aborted' });
    expect(await following).toBe('next effect');
    expect(next).toHaveBeenCalledOnce();
    release(cache.manifests.get('test')!);
    await vi.advanceTimersByTimeAsync(10);
    expect(TestAudio.calls).toHaveLength(0);
  });

  it('only primes when enabled and never invokes speech synthesis', async () => {
    const playback = await import('../../src/client/effects/callerPlayback');
    const document = new EventTarget(); vi.stubGlobal('document', document);
    let enabled = false; const remove = playback.installAutomaticCallerAudio(() => enabled);
    document.dispatchEvent(new Event('pointerdown')); expect(cache.unlock).not.toHaveBeenCalled();
    enabled = true; document.dispatchEvent(new Event('pointerdown')); expect(cache.unlock).toHaveBeenCalledOnce();
    expect(speechSynthesis.speak).not.toHaveBeenCalled(); remove();
  });
  it('plays only the local manifest URL at configured volume, without internet or TTS', async () => {
    const playback = await import('../../src/client/effects/callerPlayback'); const library = [install()];
    const playing = playback.playCaller({ key: 'a', text: '180 Punkte', files: ['180'] }, settings, new AbortController().signal, library);
    await vi.advanceTimersByTimeAsync(10);
    expect(await playing).toEqual({ fallback: false, result: 'played' });
    expect(TestAudio.calls).toEqual([{ url: file('180').url, volume: .8 }]);
    expect(fetch).not.toHaveBeenCalled(); expect(speechSynthesis.speak).not.toHaveBeenCalled();
  });
  it('rejects remote, protocol-relative and unrelated server URLs, while accepting Ingress paths', async () => {
    const playback = await import('../../src/client/effects/callerPlayback');
    expect(playback.localCallerUrl('/api/ingress/private-prefix' + file('180').url)).toContain(file('180').id);
    for (const url of ['https://remote.example/180.mp3', '//remote.example/180.mp3', '/other.wav', file('180').url + '?token=bad', file('180').url + '#fragment', '/folder/..' + file('180').url, '/\\evil.example' + file('180').url, '/api/ingress/unsafe@host' + file('180').url]) expect(() => playback.localCallerUrl(url)).toThrow();
    const playing = playback.previewCallerFile({ ...file('x'), url: 'https://remote.example/x.mp3' }, 80);
    await vi.advanceTimersByTimeAsync(5); expect((await playing).result).toBe('unavailable'); expect(TestAudio.calls).toHaveLength(0);
  });
  it('composes checkout clips from one selected local voice, without reading partial phrases', async () => {
    const playback = await import('../../src/client/effects/callerPlayback');
    const library = [install('test', { you_require: ['require'], '120': ['120'] })];
    const playing = playback.playCaller({ key: 'require', text: '120', files: [], parts: [['you_require'], ['120']] }, settings, new AbortController().signal, library);
    await vi.advanceTimersByTimeAsync(15); expect((await playing).result).toBe('played');
    expect(TestAudio.calls.map(call => call.url)).toEqual([file('require').url, file('120').url]);
    const missing = playback.playCaller({ key: 'missing', text: '119', files: [], parts: [['you_require'], ['119']] }, settings, new AbortController().signal, library);
    await vi.advanceTimersByTimeAsync(5); expect((await missing).result).toBe('unavailable'); expect(TestAudio.calls).toHaveLength(2);
  });
  it('composes triple plus number when the exact field clip is absent, before using point total', async () => {
    const playback = await import('../../src/client/effects/callerPlayback');
    const library = [install('test', { triple: ['triple'], '20': ['20'], '60': ['60'] })];
    const playing = playback.playCaller({ key: 't', text: 'Triple20', files: ['t20', '60'], parts: [['triple'], ['20']] }, settings, new AbortController().signal, library);
    await vi.advanceTimersByTimeAsync(15); expect((await playing).result).toBe('played');
    expect(TestAudio.calls.map(call => call.url)).toEqual([file('triple').url, file('20').url]);
  });
  it('reuses one voice for a random visit and never chooses noninstalled sources', async () => {
    const playback = await import('../../src/client/effects/callerPlayback');
    const library = [install('test'), install('other'), { source: { id: 'missing', name: 'missing', type: 'url' as const }, manifest: null, job: null }];
    vi.spyOn(Math, 'random').mockReturnValueOnce(.1).mockReturnValueOnce(.9);
    const options = { ...settings, random: true };
    const first = playback.playCaller({ key: 'a', text: '180', files: ['180'], voiceKey: 'visit' }, options, new AbortController().signal, library);
    const second = playback.playCaller({ key: 'b', text: '180', files: ['180'], voiceKey: 'visit' }, options, new AbortController().signal, library);
    await vi.advanceTimersByTimeAsync(20); expect((await first).result).toBe('played'); expect((await second).result).toBe('played');
    expect(TestAudio.calls.map(call => call.url)).toEqual(Array(2).fill(file('180').url));
    vi.restoreAllMocks();
  });
  it('shares a serial lane with effects and previews and cancels pending caller work on leaving', async () => {
    const playback = await import('../../src/client/effects/callerPlayback');
    const { queueAudio } = await import('../../src/client/effects/audioQueue');
    const library = [install()], order: string[] = [];
    const effect = queueAudio(async () => { order.push('effect-start'); await new Promise(resolve => setTimeout(resolve, 20)); order.push('effect-end'); }, new AbortController().signal);
    const done = vi.fn(), queue = new playback.CallerQueue(done);
    queue.enqueue({ key: 'a', text: '180', files: ['180'] }, settings, library);
    await vi.advanceTimersByTimeAsync(10); expect(TestAudio.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(20); await effect; expect(order).toEqual(['effect-start', 'effect-end']); expect(done).toHaveBeenCalledOnce();
    queue.enqueue({ key: 'b', text: '180', files: ['180'] }, settings, library);
    queue.enqueue({ key: 'c', text: '180', files: ['180'] }, settings, library);
    await vi.advanceTimersByTimeAsync(0); queue.stop(); await vi.advanceTimersByTimeAsync(20);
    expect(done).toHaveBeenCalledOnce(); expect(TestAudio.maxActive).toBe(1);
  });
});
