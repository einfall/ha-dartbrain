import { getCenterSquareCrop } from './frame';
import type { TrainingFrame } from '../../shared/trainingFrame';
import type { Point2D } from '../../shared/vision/types';

interface FrozenInput { canvas: HTMLCanvasElement; generation: number }
interface RetainedFrame extends FrozenInput {
  metadata: Omit<TrainingFrame, 'tip'>;
  tips: Point2D[];
  png?: Promise<Blob | null>;
}

// A throw window closes in at most 750 ms. Keep a few observations for normal network latency,
// including frames with several visible tips. Requests refer to a frame ID, never to "the latest".
const MAX_FRAMES = 4;

export class TrainingFrames {
  private context: string | null = null;
  private generation = 0;
  private frames = new Map<string, RetainedFrame>();
  private scratch: HTMLCanvasElement | null = null;
  private uploads = new Set<AbortController>();
  private timer?: ReturnType<typeof setTimeout>;

  setContext(context: string | null): void {
    if (this.context === context) return;
    this.context = context;
    this.generation++;
    this.frames.clear();
    this.scratch = null;
    clearTimeout(this.timer);
    for (const upload of this.uploads) upload.abort();
    this.uploads.clear();
  }

  freeze(video: HTMLVideoElement, size: number, zoom = 1): FrozenInput | null {
    if (!this.context) return null;
    const canvas = this.scratch ??= document.createElement('canvas');
    if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;
    try {
      const context = canvas.getContext('2d');
      if (!context) return null;
      const { cropX, cropY, cropSize } = getCenterSquareCrop(video, zoom);
      context.drawImage(video, cropX, cropY, cropSize, cropSize, 0, 0, size, size);
      return { canvas, generation: this.generation };
    } catch {
      return null;
    }
  }

  remember(input: FrozenInput, metadata: RetainedFrame['metadata'], tips: Point2D[]): string | undefined {
    if (!this.context || this.generation !== input.generation || !tips.length) return;
    // Empty or unreported inferences reuse the scratch input. Once a published observation
    // owns it, its pixels must remain immutable until that observation leaves the bounded cache.
    this.scratch = null;
    if (this.frames.size >= MAX_FRAMES) {
      const [oldestId, released] = this.frames.entries().next().value!;
      this.frames.delete(oldestId);
      // The encoder may still be reading an evicted canvas. Give that one to the GC after upload.
      if (!released.png) this.scratch = released.canvas;
    }
    // A request from before a reload must never refer to an input in the new camera session.
    const frameId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    this.frames.set(frameId, { ...input, tips, metadata });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.frames.clear(), 10_000);
    return frameId;
  }
  async upload(frameId: string, tipIndex: number, token: string): Promise<void> {
    const frame = this.frames.get(frameId);
    const tip = frame?.tips[tipIndex];
    if (!frame || !tip || !this.context || this.uploads.size >= MAX_FRAMES) return;
    const controller = new AbortController();
    this.uploads.add(controller);
    try {
      // PNG encoding is deferred until this exact observation won fusion. Multiple accepted darts
      // in the same input use the same image bytes but carry their own original tip and token.
      frame.png ??= new Promise((resolve) => frame.canvas.toBlob(resolve, 'image/png'));
      const png = await frame.png;
      if (!png || controller.signal.aborted || this.generation !== frame.generation) return;
      await fetch('/api/dartbrain/training/upload/' + encodeURIComponent(token), {
        method: 'POST', credentials: 'same-origin', signal: controller.signal,
        headers: { 'Content-Type': 'image/png', 'X-DartBrain-Frame': JSON.stringify({ ...frame.metadata, tip }) },
        body: png,
      });
    } catch {
      // A revoked token, failed connection or scarce memory cannot interfere with live scoring.
    } finally {
      this.uploads.delete(controller);
    }
  }
}
