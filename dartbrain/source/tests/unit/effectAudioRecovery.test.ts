import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EffectRule } from '../../src/shared/dartEffects';
import { cameraDiagnostic } from '../../src/client/lib/cameraDiagnostics';

vi.mock('../../src/client/lib/cameraDiagnostics', () => ({ cameraDiagnostic: vi.fn() }));

const buffer = { duration: 1, length: 8000, numberOfChannels: 1 } as AudioBuffer;
const rule: EffectRule = { id: 'sound', match: { kind: 'ring', value: 'T' }, visual: null,
  sound: { kind: 'asset', url: '/sound.wav' } };

class Source extends EventTarget {
  buffer: AudioBuffer | null = null;
  timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly context: Context) { super(); }
  connect() { return this; }
  disconnect() {}
  start() {
    if ((this.buffer?.length ?? 0) > 100) this.context.sounds++;
    if (!this.context.frozen && this.context.state === 'running') {
      this.timer = setTimeout(() => this.dispatchEvent(new Event('ended')), (this.buffer?.duration ?? 0) * 1000);
    }
  }
  stop() { clearTimeout(this.timer); }
}
class Context {
  static instances: Context[] = [];
  state = 'running';
  frozen = false;
  sounds = 0;
  gains: { gain: { value: number }; connect: () => void; disconnect: () => void }[] = [];
  createGain() { const gain = { gain: { value: 1 }, connect() {}, disconnect() {} }; this.gains.push(gain); return gain; }
  neverResume = false;
  remainFrozen = false;
  private clock = 0;
  private anchor = Date.now();
  sampleRate = 8000;
  destination = {};
  onstatechange?: () => void;
  constructor() { Context.instances.push(this); }
  get currentTime() { return this.clock + (this.state === 'running' && !this.frozen ? (Date.now() - this.anchor) / 1000 : 0); }
  suspend = vi.fn(async () => { this.clock = this.currentTime; this.state = 'suspended'; this.onstatechange?.(); });
  resume = vi.fn(async () => {
    if (this.neverResume) return new Promise<void>(() => {});
    this.anchor = Date.now(); this.frozen = this.remainFrozen; this.state = 'running'; this.onstatechange?.();
  });
  createBufferSource() { return new Source(this); }
  createBuffer(_channels: number, length: number) { return { ...buffer, length, duration: length / this.sampleRate }; }
  decodeAudioData = vi.fn(async () => buffer);
}

async function setup() {
  const playback = await import('../../src/client/effects/playback');
  await playback.unlockEffectSound();
  return { playback, context: Context.instances[0] };
}
const host = {} as HTMLElement;
beforeEach(() => {
  vi.useFakeTimers(); vi.resetModules(); vi.clearAllMocks(); Context.instances = [];
  vi.stubGlobal('AudioContext', Context);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(16) })));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('effect audio recovery', () => {
  it('recovers once when a running context clock stalls and completes the retried sound', async () => {
    const { playback, context } = await setup();
    context.frozen = true;
    const playing = playback.playEffect(host, rule, '', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(250);
    expect(context.suspend).toHaveBeenCalledOnce();
    expect(context.resume).toHaveBeenCalledOnce();
    expect(context.sounds).toBe(2);
    await vi.advanceTimersByTimeAsync(1000); await playing;
    expect(cameraDiagnostic).toHaveBeenCalledWith('effects.audio', expect.objectContaining({ phase: 'recovery', reason: 'clock-stalled' }));
    expect(cameraDiagnostic).toHaveBeenCalledWith('effects.audio', expect.objectContaining({ phase: 'finished', reason: 'ended', audioClockMs: 1000 }));
  });

  it('rechecks after decoding interrupted the context, before starting the sound', async () => {
    const { playback, context } = await setup();
    context.decodeAudioData.mockImplementationOnce(async () => { await context.suspend(); return buffer; });
    const playing = playback.playEffect(host, rule, '', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1000); await playing;
    expect(context.resume).toHaveBeenCalledOnce();
    expect(context.sounds).toBe(1);
    expect(cameraDiagnostic).toHaveBeenCalledWith('effects.audio', expect.objectContaining({ phase: 'finished', reason: 'ended' }));
  });

  it('stops after one recovery attempt if the audio clock remains frozen', async () => {
    const { playback, context } = await setup();
    context.frozen = true; context.remainFrozen = true;
    const playing = playback.playEffect(host, rule, '', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(500); await playing;
    expect(context.sounds).toBe(2);
    expect(context.suspend).toHaveBeenCalledOnce(); expect(context.resume).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('deduplicates foreground events while repairing a running context', async () => {
    const { playback, context } = await setup();
    const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const window = new EventTarget();
    vi.stubGlobal('document', document); vi.stubGlobal('window', window);
    const stop = playback.installAutomaticEffectSound();
    context.frozen = true;
    document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('pageshow'));
    await vi.advanceTimersByTimeAsync(0);
    expect(context.suspend).toHaveBeenCalledOnce(); expect(context.resume).toHaveBeenCalledOnce();
    expect(context.frozen).toBe(false);
    stop();
    document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0);
    expect(context.suspend).toHaveBeenCalledOnce();
  });

  it('bounds a resume that never settles and does not start a blocked sound', async () => {
    const { playback, context } = await setup();
    await context.suspend(); context.neverResume = true;
    const playing = playback.playEffect(host, rule, '', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(3100); await playing;
    expect(context.sounds).toBe(0);
    expect(cameraDiagnostic).toHaveBeenCalledWith('effects.audio', expect.objectContaining({ phase: 'skipped', reason: 'browser-blocked' }));
  });

  it('clears the decoded cache after replacing a closed context', async () => {
    const { playback, context } = await setup();
    let playing = playback.playEffect(host, rule, '', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1000); await playing;
    context.state = 'closed';
    playing = playback.playEffect(host, rule, '', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1000); await playing;
    expect(Context.instances).toHaveLength(2);
    expect(Context.instances[1].decodeAudioData).toHaveBeenCalledOnce();
  });

  it('distinguishes an intentionally silent rule from a failed sound load', async () => {
    const { playback } = await setup();
    await playback.playEffect(host, { ...rule, sound: null }, '', new AbortController().signal);
    expect(cameraDiagnostic).toHaveBeenCalledWith('effects.audio', expect.objectContaining({ phase: 'skipped', reason: 'rule-has-no-sound' }));
    vi.mocked(fetch).mockRejectedValueOnce(new Error('Unavailable'));
    await playback.playEffect(host, rule, '', new AbortController().signal);
    expect(cameraDiagnostic).toHaveBeenCalledWith('effects.audio', expect.objectContaining({ phase: 'error', reason: 'sound-load-or-decode' }));
    expect(vi.mocked(cameraDiagnostic).mock.calls.some(([, details]) => (details as { reason?: string })?.reason === 'no-decoded-sound')).toBe(false);
  });
});


it('applies caller volume with WebAudio gain rather than unsupported iPad element volume', async () => {
  const { unlockEffectSound, playLocalSound } = await import('../../src/client/effects/playback');
  await unlockEffectSound();
  const playing = playLocalSound('/api/dartbrain/callers/test/files/' + 'a'.repeat(64) + '.wav', 80, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(1200);
  expect(await playing).toBe('played');
  expect(Context.instances[0].gains.map(gain => gain.gain.value)).toEqual([0.8]);
});
