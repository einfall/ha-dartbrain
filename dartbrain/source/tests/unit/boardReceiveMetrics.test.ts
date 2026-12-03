import { afterEach, describe, expect, it, vi } from 'vitest';
import { BoardReceiveMetrics, boardReceiveLabels } from '../../src/client/media/boardReceiveMetrics';
import { registerVideoCanvas, watchBoardCanvas, watchBoardVideo } from '../../src/client/media/boardPresentation';

describe('display-side board camera windows', () => {
  it('starts each camera with placeholders, then measures low-cadence received images', () => {
    let time = 0;
    const meter = new BoardReceiveMetrics(false, () => time, () => 1000);
    expect(boardReceiveLabels(meter.sample())).toEqual(['–', '–']);
    time = 500; meter.receive(30_000); meter.present();
    time = 2000; meter.receive(30_000); meter.present();
    time = 3000;
    expect(meter.sample()).toMatchObject({ fps: 2 / 3, bytesPerSecond: 20_000 });
    expect(boardReceiveLabels(meter.getSnapshot())).toEqual(['0,7 FPS', '0,02 MB/s']);
    // A selected new camera never inherits the previous camera's numbers.
    const next = new BoardReceiveMetrics(false, () => time);
    expect(boardReceiveLabels(next.sample())).toEqual(['–', '–']);
    time = 6000;
    expect(boardReceiveLabels(meter.sample())).toEqual(['0,0 FPS', '0,00 MB/s']);
  });
  it('labels local preview network traffic as zero and pads startup rather than inventing a burst', () => {
    let time = 0;
    const meter = new BoardReceiveMetrics(true, () => time);
    expect(boardReceiveLabels(meter.sample())).toEqual(['–', '–']);
    meter.receive(1_000_000); meter.present(25); time = .1;
    expect(boardReceiveLabels(meter.sample())).toEqual(['25 FPS', 'Lokal · 0 MB/s']);
    time = 3001;
    expect(meter.sample()).toMatchObject({ fps: 0, bytesPerSecond: 0 });
  });
  it('received bytes do not establish that a picture has been displayed', () => {
    const meter = new BoardReceiveMetrics(false, () => 1000);
    meter.receive(400_000); meter.present(0); meter.present(NaN); meter.receive(-1);
    expect(boardReceiveLabels(meter.sample())).toEqual(['–', '0,40 MB/s']);
  });
});

describe('actual preview presentation', () => {
  let raf: Map<number, FrameRequestCallback>;
  let id: number;
  function setup() {
    raf = new Map(); id = 0;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { raf.set(++id, cb); return id; });
    vi.stubGlobal('cancelAnimationFrame', (key: number) => raf.delete(key));
    vi.stubGlobal('IntersectionObserver', undefined);
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  }
  function tick() { const [key, fn] = raf.entries().next().value!; raf.delete(key); fn(0); }
  afterEach(() => vi.unstubAllGlobals());

  it('coalesces multiple canvas decoder paints into one shown frame and retains received bytes', () => {
    setup();
    const canvas = { isConnected: true } as HTMLCanvasElement;
    const activity = registerVideoCanvas(canvas);
    const meter = new BoardReceiveMetrics(false, () => 1000);
    const stop = watchBoardCanvas(canvas, meter);
    activity.received(100); activity.received(200); activity.painted(); activity.painted(); tick(); tick();
    expect(meter.sample()).toMatchObject({ fps: 1, bytesPerSecond: 300 });
    (document as unknown as { hidden: boolean }).hidden = true;
    activity.painted(); tick();
    expect(meter.sample().fps).toBe(1);
    stop(); activity.received(500);
    expect(meter.sample().bytesPerSecond).toBe(300);
    expect(raf.size).toBe(0);
  });
  it('uses compositor-presented frame metadata and avoids catch-up from hidden video', () => {
    setup();
    let next: VideoFrameRequestCallback | undefined;
    const video = { isConnected: true, requestVideoFrameCallback: (cb: VideoFrameRequestCallback) => { next = cb; return 1; }, cancelVideoFrameCallback: vi.fn() } as unknown as HTMLVideoElement;
    const meter = new BoardReceiveMetrics(true, () => 1000);
    const stop = watchBoardVideo(video, meter);
    next!(0, { presentedFrames: 100 } as VideoFrameCallbackMetadata);
    next!(0, { presentedFrames: 124 } as VideoFrameCallbackMetadata);
    expect(meter.sample().fps).toBe(25);
    (document as unknown as { hidden: boolean }).hidden = true; document.dispatchEvent(new Event('visibilitychange'));
    next!(0, { presentedFrames: 200 } as VideoFrameCallbackMetadata);
    (document as unknown as { hidden: boolean }).hidden = false; document.dispatchEvent(new Event('visibilitychange'));
    next!(0, { presentedFrames: 300 } as VideoFrameCallbackMetadata);
    expect(meter.sample().fps).toBe(26);
    stop(); expect(video.cancelVideoFrameCallback).toHaveBeenCalled();
  });
  it('does not count the held canvas picture when selecting a new physical source', () => {
    setup();
    const canvas = { isConnected: true } as HTMLCanvasElement;
    const activity = registerVideoCanvas(canvas); activity.painted();
    const meter = new BoardReceiveMetrics(false, () => 1000);
    const stop = watchBoardCanvas(canvas, meter);
    tick(); tick(); expect(meter.sample().fps).toBeNull();
    activity.painted(); tick(); expect(meter.sample().fps).toBe(1);
    stop();
  });
  it('subtracts dropped frames in older playback-quality APIs instead of counting animation ticks', () => {
    setup(); let total = 10, dropped = 0;
    const video = { isConnected: true, getVideoPlaybackQuality: () => ({ totalVideoFrames: total, droppedVideoFrames: dropped }) } as unknown as HTMLVideoElement;
    const meter = new BoardReceiveMetrics(true, () => 1000);
    const stop = watchBoardVideo(video, meter);
    tick(); total = 14; dropped = 1; tick(); tick();
    expect(meter.sample().fps).toBe(3);
    stop(); expect(raf.size).toBe(0);
  });
});
