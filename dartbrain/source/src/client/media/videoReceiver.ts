// The viewer's half: encoded frames off an unreliable channel, back into a picture.
//
// Everything hard here is a consequence of the channel being `ordered: false, maxRetransmits: 0`.
// Frames go missing and frames arrive late, and a decoder handed a delta frame whose predecessor
// never came does not produce a late picture — it produces a wrong one, and keeps producing wrong
// ones until the next keyframe. So this drops rather than hopes:
//
//   · nothing at all until a keyframe arrives, because a keyframe is the only frame that means
//     anything on its own (annexb, so it carries its own SPS/PPS — see videoPublisher.ts);
//   · anything at or behind what has already been decoded, which is a frame that took the scenic
//     route;
//   · everything after a gap, until the next keyframe — and it asks for one rather than waiting for
//     the publisher's next scheduled keyframe.
//
// The picture lands in a canvas this owns. Handing a `VideoFrame` out to React would make its
// lifetime somebody else's problem, and a leaked one is a held GPU texture.

import type { VideoFeedId, VideoProfile } from '../../shared/media';
import { VIDEO } from '../../shared/media';
import { unpackVideo } from './frames';
import type { BoardGeometry } from '../../shared/vision/feedGeometry';
import { registerVideoCanvas } from './boardPresentation';

export interface ReceiverStats {
  /** Frames handed to the decoder. */
  decoded: number;
  /** Frames thrown away: stale, or after a gap with no keyframe yet. */
  dropped: number;
  /** Gaps seen in the sequence — the honest measure of what the channel is losing. */
  gaps: number;
  recoveryRequests: number;
  recoveries: number;
  bytes: number;
  /** Whether a keyframe has been seen at all. False here means a black rectangle is expected. */
  started: boolean;
  /** Resting framing committed with the painted frame, held through zooms. Null means unlocated. */
  restingGeometry: BoardGeometry | null;
  error?: string;
}

export interface VideoReceiver {
  /** One message off the media channel. */
  accept(data: ArrayBuffer): void;
  /** Where the picture is. Attach it to the DOM to show the feed. */
  readonly canvas: HTMLCanvasElement;
  stats(): ReceiverStats;
  close(): void;
}

export interface ReceiverOptions {
  profile: VideoProfile;
  feedId: VideoFeedId;
  /** Ask the publisher for a keyframe. Called when there is no way forward without one. */
  requestKeyframe: () => void;
  /** A decoded frame was actually painted and is safe to put on screen. */
  onFrame?: () => void;
}

/**
 * How many frames may be waiting on the decoder before the oldest is forgotten.
 *
 * Roughly eight seconds at fifteen a second, so it cannot be reached by an ordinary decode latency —
 * only by a decoder that has stopped emitting entirely. See where it is applied.
 */
const MAX_PENDING_GEOMETRY = 120;
// A broken codec/device must not allocate decoders forever. A painted frame proves the replacement
// works and replenishes this budget; merely submitting a keyframe does not.
const MAX_DECODER_RECREATIONS = 3;

export function createVideoReceiver({ profile, feedId, requestKeyframe, onFrame }: ReceiverOptions): VideoReceiver {
  const canvas = document.createElement('canvas');
  canvas.width = profile.width;
  canvas.height = profile.height;
  const context = canvas.getContext('2d', { alpha: false });
  const activity = registerVideoCanvas(canvas);

  let stats: ReceiverStats = { decoded: 0, dropped: 0, gaps: 0, recoveryRequests: 0, recoveries: 0, bytes: 0, started: false, restingGeometry: null };
  let lastSeq = -1;
  /** Whether the stream is decodable from here. False until a keyframe, and again after a gap. */
  let synced = false;
  let closed = false;
  let queuedGeometry: BoardGeometry | null = null;
  const pendingGeometry = new Map<number, BoardGeometry | null>();
  let recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  let decoder: VideoDecoder | null = null;
  let decoderGeneration = 0;
  let recreations = 0;
  let retryDecoderAt = 0;
  let decoderExhausted = false;

  function cancelRecovery(): void {
    if (recoveryTimer !== null) clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }

  // Retry independently of packet arrival: the publisher may be withholding undecodable deltas,
  // and a repair keyframe can itself disappear on the unreliable media channel.
  function recover(): void {
    synced = false;
    if (closed || decoderExhausted || recoveryTimer !== null) return;
    recoveryTimer = setTimeout(() => {
      recoveryTimer = null;
      recover();
    }, VIDEO.keyframeMinIntervalMs);
    stats = { ...stats, recoveryRequests: stats.recoveryRequests + 1 };
    requestKeyframe();
  }

  function clearPending(): void {
    pendingGeometry.clear();
    queuedGeometry = stats.restingGeometry;
  }

  function retireDecoder(): void {
    const previous = decoder;
    decoder = null;
    decoderGeneration += 1;
    clearPending();
    try { previous?.close(); } catch { /* a fatal codec error has already closed it */ }
  }

  function decoderFailed(error: unknown, fatal: boolean): void {
    stats = { ...stats, error: error instanceof Error ? error.message : String(error) };
    clearPending();
    if (fatal) {
      retireDecoder();
      retryDecoderAt = performance.now() + VIDEO.keyframeMinIntervalMs;
      if (recreations >= MAX_DECODER_RECREATIONS) {
        decoderExhausted = true;
        stats = { ...stats, error: `${stats.error} (decoder recovery limit reached)` };
        cancelRecovery();
      }
    }
    recover();
  }

  function configureDecoder(initial = false): boolean {
    if (closed || decoderExhausted || (!initial && performance.now() < retryDecoderAt)) return false;
    if (!initial && recreations >= MAX_DECODER_RECREATIONS) {
      decoderExhausted = true;
      stats = { ...stats, error: 'Video decoder unavailable (decoder recovery limit reached)' };
      cancelRecovery();
      return false;
    }
    if (!initial) recreations += 1;
    const generation = ++decoderGeneration;
    try {
      const next = new VideoDecoder({
        output: (frame) => {
          try {
            // Browsers may already have queued callbacks when close/error retires a decoder.
            // A sequence number alone cannot establish which decoder produced that picture.
            if (closed || generation !== decoderGeneration || !context) return;
            const restingGeometry = pendingGeometry.get(frame.timestamp);
            if (restingGeometry === undefined) return;
            for (const seq of pendingGeometry.keys()) {
              if (seq > frame.timestamp) break;
              pendingGeometry.delete(seq);
            }
            context.drawImage(frame, 0, 0, canvas.width, canvas.height);
            activity.painted();
            recreations = 0;
            stats = { ...stats, restingGeometry, error: undefined };
            onFrame?.();
          } finally {
            frame.close();
          }
        },
        error: (error) => {
          if (closed || generation !== decoderGeneration) return;
          // WebCodecs closes a decoder before invoking this callback. It cannot be configured or
          // decoded again; wait for a fresh keyframe and construct a replacement instead.
          decoderFailed(error, true);
        },
      });
      decoder = next;
      next.configure({
        codec: profile.codec,
        codedWidth: profile.width,
        codedHeight: profile.height,
        // Annex B keyframes carry SPS/PPS, so a replacement needs no out-of-band description.
        optimizeForLatency: true,
      });
      return next.state === 'configured';
    } catch (error) {
      decoderFailed(error, true);
      return false;
    }
  }

  configureDecoder(true);

  function drop(): void {
    stats = { ...stats, dropped: stats.dropped + 1 };
  }

  return {
    canvas,

    accept(data: ArrayBuffer): void {
      if (closed) return;
      const frame = unpackVideo(data);
      if (!frame) { drop(); return; }

      const { header, payload } = frame;
      if (header.feedId !== feedId) { drop(); return; }
      // These bytes arrived even if sequence recovery or a busy decoder drops their picture.
      activity.received(data.byteLength);

      // Behind what we have already shown. Unordered delivery, not corruption.
      if (header.seq <= lastSeq) { drop(); return; }

      if (!header.key && synced && header.seq !== lastSeq + 1) {
        // A hole. Every frame after it predicts from something we never received, so there is no
        // point decoding any of them — and no point waiting for the publisher's next scheduled
        // keyframe when asking costs one message.
        stats = { ...stats, gaps: stats.gaps + 1 };
        recover();
      }

      lastSeq = header.seq;

      if (!synced && !header.key) {
        recover();
        drop();
        return;
      }

      if (decoder?.state !== 'configured') {
        if (decoder) {
          retireDecoder();
          retryDecoderAt = performance.now() + VIDEO.keyframeMinIntervalMs;
        }
        if (!header.key || !configureDecoder()) { recover(); drop(); return; }
      }
      const activeDecoder = decoder!;

      const restingGeometry = header.restingGeometry === undefined
        ? queuedGeometry : header.restingGeometry;
      pendingGeometry.set(header.seq, restingGeometry);
      // Bounded for the same reason the publisher's pairing queue is: this map is pruned by decoder
      // output, so a decoder that keeps accepting frames and stops emitting them would grow it
      // without limit on packets from another machine. Dropping the oldest costs that frame its
      // picture if it ever does come out — but at this depth the decoder is eight seconds behind and
      // those pictures are of a board nobody is still throwing at.
      while (pendingGeometry.size > MAX_PENDING_GEOMETRY) {
        const oldest = pendingGeometry.keys().next();
        if (oldest.done) break;
        pendingGeometry.delete(oldest.value);
      }
      try {
        activeDecoder.decode(new EncodedVideoChunk({
          type: header.key ? 'key' : 'delta',
          // Paint immediately, without scheduling by source time. A unique sequence timestamp
          // pairs outputs with metadata even when the source encoder repeats timestamps.
          timestamp: header.seq,
          data: payload,
        }));
        if (header.key) {
          if (recoveryTimer !== null) stats = { ...stats, recoveries: stats.recoveries + 1 };
          cancelRecovery();
          synced = true;
          stats = { ...stats, started: true };
        }
        queuedGeometry = restingGeometry;
        stats = {
          ...stats,
          decoded: stats.decoded + 1,
          bytes: stats.bytes + payload.byteLength,
        };
      } catch (e) {
        decoderFailed(e, activeDecoder.state === 'closed');
      }
    },

    stats(): ReceiverStats { return stats; },

    close(): void {
      if (closed) return;
      closed = true;
      cancelRecovery();
      retireDecoder();
    },
  };
}

/** Whether this browser can watch a feed at all. Same generation of support as `canPublish`. */
export function canReceive(): boolean {
  return typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function';
}
