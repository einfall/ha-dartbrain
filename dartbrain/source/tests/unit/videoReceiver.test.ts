import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_DEFAULTS } from '../../src/shared/config';
import { VIDEO, videoProfile } from '../../src/shared/media';
import type { BoardGeometry } from '../../src/shared/vision/feedGeometry';
import { packVideo } from '../../src/client/media/frames';
import { createVideoReceiver } from '../../src/client/media/videoReceiver';
import { BoardReceiveMetrics } from '../../src/client/media/boardReceiveMetrics';
import { watchBoardCanvas } from '../../src/client/media/boardPresentation';

const FEED_ID = '12345678-1234-4123-8123-123456789abc';
const A: BoardGeometry = { homography: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  lensK1: 0, shot: { x: 0, y: 0, size: 1 } };
const B: BoardGeometry = { ...A, shot: { x: 0.25, y: 0.25, size: 0.5 } };

function packet(seq: number, restingGeometry?: BoardGeometry | null, key = false) {
  // Repeated source timestamps must not confuse pairing at the decoder.
  return packVideo({ feedId: FEED_ID, seq, key, timestamp: 0, restingGeometry }, new Uint8Array([1]));
}

let callbacks: VideoDecoderInit;
const drawImage = vi.fn();
const decode = vi.fn();
const configure = vi.fn();
let decoders: Array<{ state: CodecState; callbacks: VideoDecoderInit; close: ReturnType<typeof vi.fn> }> = [];

beforeEach(() => {
  vi.useFakeTimers();
  decoders = [];
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage }) }) });
  vi.stubGlobal('VideoDecoder', class {
    state: CodecState = 'unconfigured';
    callbacks: VideoDecoderInit;
    constructor(init: VideoDecoderInit) {
      this.callbacks = callbacks = {
        output: init.output,
        error: error => {
          this.state = 'closed'; // Fatal WebCodecs errors close the decoder before notification.
          init.error(error);
        },
      };
      decoders.push(this);
    }
    configure(config: VideoDecoderConfig) {
      if (this.state === 'closed') throw new DOMException('decoder is closed', 'InvalidStateError');
      configure(config);
      this.state = 'configured';
    }
    decode(chunk: EncodedVideoChunk) {
      if (this.state !== 'configured') throw new DOMException('decoder is closed', 'InvalidStateError');
      decode(chunk);
    }
    close = vi.fn(() => { this.state = 'closed'; });
  });
  vi.stubGlobal('EncodedVideoChunk', class {
    constructor(init: EncodedVideoChunkInit) { Object.assign(this, init); }
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

function paint(seq: number, decoderCallbacks = callbacks) {
  const close = vi.fn();
  decoderCallbacks.output({ timestamp: seq, close } as unknown as VideoFrame);
  expect(close).toHaveBeenCalledOnce();
}
function receiver() {
  const onFrame = vi.fn();
  const requestKeyframe = vi.fn();
  const feed = createVideoReceiver({ feedId: FEED_ID, profile: videoProfile(CONFIG_DEFAULTS.media.video),
    requestKeyframe, onFrame });
  return { feed, onFrame, requestKeyframe };
}

describe('resting geometry at decoder output', () => {
  it('measures all valid received payload bytes while only presented decoded pictures establish FPS', () => {
    const { feed } = receiver();
    Object.defineProperty(feed.canvas, 'isConnected', { value: true });
    let tick: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { tick = cb; return 1; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const meter = new BoardReceiveMetrics(false, () => 1000);
    const stop = watchBoardCanvas(feed.canvas, meter);
    const key = packet(0, undefined, true), lostDelta = packet(2);
    feed.accept(key); feed.accept(lostDelta);
    expect(feed.stats().decoded).toBe(1); expect(feed.stats().dropped).toBe(1);
    tick!(0);
    expect(meter.sample()).toMatchObject({ fps: null, bytesPerSecond: key.byteLength + lostDelta.byteLength });
    paint(0); tick!(0);
    expect(meter.sample().fps).toBe(1);
    feed.accept(lostDelta); tick!(0);
    expect(meter.sample()).toMatchObject({ fps: 1, bytesPerSecond: key.byteLength + 2 * lostDelta.byteLength });
    stop(); feed.close();
  });
  it('commits the matching geometry only when that frame is painted', () => {
    const { feed, onFrame } = receiver();
    feed.accept(packet(0, A, true));
    feed.accept(packet(1));
    feed.accept(packet(2, B));
    expect(feed.stats().restingGeometry).toBeNull();
    expect(drawImage).not.toHaveBeenCalled();
    onFrame.mockImplementation(() => expect(feed.stats().restingGeometry).toEqual(A));
    paint(0);
    paint(1);
    onFrame.mockImplementation(() => expect(feed.stats().restingGeometry).toEqual(B));
    paint(2);
    expect(decode.mock.calls.map(([chunk]) => chunk.timestamp)).toEqual([0, 1, 2]);
    expect(onFrame).toHaveBeenCalledTimes(3);
    feed.close();
  });

  it('holds through an unchanged keyframe and resets with the restarted camera picture', () => {
    const { feed } = receiver();
    feed.accept(packet(0, A, true));
    paint(0);
    feed.accept(packet(1, undefined, true));
    paint(1);
    expect(feed.stats().restingGeometry).toEqual(A);
    feed.accept(packet(2, null, true));
    feed.accept(packet(3));
    expect(feed.stats().restingGeometry).toEqual(A);
    paint(2);
    expect(feed.stats().restingGeometry).toBeNull();
    paint(3);
    expect(feed.stats().restingGeometry).toBeNull();
    feed.accept(packet(4, B));
    paint(4);
    expect(feed.stats().restingGeometry).toEqual(B);
    feed.close();
  });

  it('carries resolved state through skipped decoder outputs and ignores late outputs', () => {
    const { feed } = receiver();
    feed.accept(packet(0, A, true));
    feed.accept(packet(1));
    paint(1);
    expect(feed.stats().restingGeometry).toEqual(A);
    feed.accept(packet(2, null));
    feed.accept(packet(3));
    paint(3);
    paint(0);
    expect(feed.stats().restingGeometry).toBeNull();
    expect(drawImage).toHaveBeenCalledTimes(2);
    feed.close();
  });

  it('does not apply stale or unsynchronized packets and repairs a lost reset on a keyframe', () => {
    const { feed, requestKeyframe } = receiver();
    feed.accept(packet(0, A, true));
    paint(0);
    // Reset on sequence 1 was lost in transit; delta 2 is unusable.
    feed.accept(packet(2, B));
    feed.accept(packet(1, null));
    expect(feed.stats().restingGeometry).toEqual(A);
    expect(decode).toHaveBeenCalledOnce();
    expect(requestKeyframe).toHaveBeenCalledOnce();
    feed.accept(packet(3, null, true));
    paint(3);
    expect(feed.stats().restingGeometry).toBeNull();
    feed.close();
  });

  it('keeps painted geometry when decode throws synchronously', () => {
    const { feed } = receiver();
    feed.accept(packet(0, A, true));
    paint(0);
    decode.mockImplementationOnce(() => { throw new Error('decode failed'); });
    feed.accept(packet(1, B));
    paint(1);
    expect(feed.stats().restingGeometry).toEqual(A);
    feed.accept(packet(2, undefined, true));
    paint(2);
    expect(feed.stats().restingGeometry).toEqual(A);
    feed.close();
  });

  it('discards pending metadata on asynchronous decode failure and close', () => {
    const { feed, onFrame } = receiver();
    feed.accept(packet(0, A, true));
    paint(0);
    feed.accept(packet(1, B));
    callbacks.error(new DOMException('decode failed'));
    paint(1);
    expect(feed.stats().restingGeometry).toEqual(A);
    feed.accept(packet(2, null, true));
    feed.close();
    paint(2);
    expect(feed.stats().restingGeometry).toEqual(A);
    expect(onFrame).toHaveBeenCalledOnce();
  });
});

describe('keyframe recovery retries', () => {
  it('retries a lost repair during packet silence and stops after repair', () => {
    const { feed, requestKeyframe } = receiver();
    feed.accept(packet(0, A, true));
    feed.accept(packet(2));
    expect(requestKeyframe).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(499);
    expect(requestKeyframe).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1); // The first requested repair was lost.
    expect(requestKeyframe).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(500);
    expect(requestKeyframe).toHaveBeenCalledTimes(3);
    feed.accept(packet(5, B, true));
    paint(5);
    expect(feed.stats()).toMatchObject({ recoveryRequests: 3, recoveries: 1, restingGeometry: B });
    vi.advanceTimersByTime(2000);
    expect(requestKeyframe).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
    feed.close();
  });

  it('uses one timer before the first keyframe and ignores stale keyframes', () => {
    const { feed, requestKeyframe } = receiver();
    feed.accept(packet(2));
    feed.accept(packet(3));
    feed.accept(packet(1, A, true));
    expect(requestKeyframe).toHaveBeenCalledTimes(1);
    expect(decode).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(500);
    expect(requestKeyframe).toHaveBeenCalledTimes(2);
    feed.close();
    vi.advanceTimersByTime(2000);
    expect(requestKeyframe).toHaveBeenCalledTimes(2);
  });

  it('does not complete recovery when submitting the keyframe throws', () => {
    const { feed, requestKeyframe } = receiver();
    feed.accept(packet(1));
    decode.mockImplementationOnce(() => { throw new Error('busy'); });
    feed.accept(packet(2, A, true));
    expect(feed.stats()).toMatchObject({ started: false, recoveries: 0 });
    vi.advanceTimersByTime(500);
    expect(requestKeyframe).toHaveBeenCalledTimes(2);
    feed.accept(packet(3, A, true));
    expect(feed.stats().recoveries).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    feed.close();
  });

  it('retries existing decoder error recovery without adding timers per error', () => {
    const { feed, requestKeyframe } = receiver();
    feed.accept(packet(0, A, true));
    callbacks.error(new DOMException('decode failed'));
    callbacks.error(new DOMException('decode failed again'));
    expect(requestKeyframe).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(requestKeyframe).toHaveBeenCalledTimes(3);
    feed.close();
    expect(vi.getTimerCount()).toBe(0);
  });
});


describe('fatal decoder recovery', () => {
  it('recreates and configures a closed decoder only after cooldown and a new keyframe', () => {
    const { feed, requestKeyframe, onFrame } = receiver();
    feed.accept(packet(0, A, true));
    paint(0);
    feed.accept(packet(1, B));
    const failed = decoders[0];
    failed.callbacks.error(new DOMException('codec crashed', 'EncodingError'));
    expect(failed.state).toBe('closed');
    expect(requestKeyframe).toHaveBeenCalledOnce();
    feed.accept(packet(2, B, true)); // A burst of repair packets cannot allocate decoders.
    expect(decoders).toHaveLength(1);
    vi.advanceTimersByTime(VIDEO.keyframeMinIntervalMs);
    feed.accept(packet(3));
    expect(decoders).toHaveLength(1);
    feed.accept(packet(4, B, true));
    expect(decoders).toHaveLength(2);
    expect(configure).toHaveBeenCalledTimes(2);
    expect(decode.mock.calls.map(([chunk]) => chunk.timestamp)).toEqual([0, 1, 4]);
    paint(1, failed.callbacks);
    paint(4, failed.callbacks); // Even a matching timestamp from the retired generation is stale.
    expect(feed.stats().restingGeometry).toEqual(A);
    expect(onFrame).toHaveBeenCalledOnce();
    failed.callbacks.error(new DOMException('late error'));
    expect(decoders[1].state).toBe('configured');
    paint(4);
    expect(feed.stats()).toMatchObject({ restingGeometry: B, recoveries: 1, error: undefined });
    expect(onFrame).toHaveBeenCalledTimes(2);
    feed.close();
  });

  it('bounds repeated fatal failures even when every keyframe submission appears successful', () => {
    const { feed, requestKeyframe } = receiver();
    feed.accept(packet(0, A, true));
    // No output ever arrives: accepting keyframes must not reset the retry budget.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      callbacks.error(new DOMException('permanently broken codec'));
      vi.advanceTimersByTime(VIDEO.keyframeMinIntervalMs);
      feed.accept(packet(attempt + 1, B, true));
    }
    expect(decoders).toHaveLength(4); // Initial decoder plus three replacements.
    expect(feed.stats().error).toContain('recovery limit reached');
    const requests = requestKeyframe.mock.calls.length;
    vi.advanceTimersByTime(60_000);
    for (let seq = 5; seq < 50; seq += 1) feed.accept(packet(seq, B, true));
    expect(decoders).toHaveLength(4);
    expect(requestKeyframe).toHaveBeenCalledTimes(requests);
    expect(vi.getTimerCount()).toBe(0);
    feed.close();
  });

  it('also bounds decoders that close without delivering their error callback', () => {
    const { feed } = receiver();
    feed.accept(packet(0, A, true));
    for (let attempt = 0; attempt < 4; attempt += 1) {
      decoders.at(-1)!.state = 'closed';
      feed.accept(packet(attempt * 2 + 1, B, true));
      vi.advanceTimersByTime(VIDEO.keyframeMinIntervalMs);
      feed.accept(packet(attempt * 2 + 2, B, true));
    }
    expect(decoders).toHaveLength(4);
    expect(feed.stats().error).toContain('recovery limit reached');
    expect(vi.getTimerCount()).toBe(0);
    feed.close();
  });

  it('allows another recovery budget only after a replacement paints a frame', () => {
    const { feed } = receiver();
    for (let seq = 0; seq < 6; seq += 1) {
      feed.accept(packet(seq, A, true));
      paint(seq);
      callbacks.error(new DOMException('intermittent failure'));
      vi.advanceTimersByTime(VIDEO.keyframeMinIntervalMs);
    }
    expect(decoders).toHaveLength(6);
    expect(feed.stats().error).not.toContain('recovery limit reached');
    feed.close();
  });

  it('retries failed configuration and never resurrects after close', () => {
    configure.mockImplementationOnce(() => { throw new DOMException('device unavailable'); });
    const { feed } = receiver();
    expect(decoders[0].state).toBe('closed');
    vi.advanceTimersByTime(VIDEO.keyframeMinIntervalMs);
    feed.accept(packet(0, A, true));
    expect(decoders).toHaveLength(2);
    paint(0);
    expect(feed.stats().error).toBeUndefined();
    callbacks.error(new DOMException('failed again'));
    feed.close();
    vi.advanceTimersByTime(10_000);
    feed.accept(packet(1, B, true));
    paint(1);
    expect(decoders).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
