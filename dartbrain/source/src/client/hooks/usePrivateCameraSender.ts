import { useEffect, useRef } from 'react';
import type { ServerMessage } from '../../shared/protocol';
import type { IceServerConfig } from '../../shared/media';
import { PRIVATE_PREVIEW_LEASE_MS, type PrivateCameraPreviewSignal } from '../../shared/privateCameraPreview';
import { getCenterSquareCrop } from '../vision/frame';
import type { CameraTransmission } from '../media/cameraTransmission';
import { gatheredDescription } from '../media/privateCameraPeer';

export interface NativePreviewBridge {
  readonly transmission?: CameraTransmission;
  nativeSource(): { video: HTMLVideoElement; zoom: number; width: number } | null;
  setNativePreview(active: boolean): void;
}
interface SenderSession {
  id: string;
  pc: RTCPeerConnection | null;
  stream: MediaStream | null;
  deadline: number;
  closed: boolean;
  timer: ReturnType<typeof setInterval>;
  raf: number;
  sourceVideo: HTMLVideoElement | null;
  callback: number;
  stop: () => void;
}

/** One owner lease creates one native video-track connection, unrelated to public match sharing. */
export function usePrivateCameraSender({
  send,
  connected,
  source,
  iceServers = [],
}: {
  send: (message: object) => void | boolean;
  connected: boolean;
  source: NativePreviewBridge;
  iceServers?: IceServerConfig[];
}) {
  const latest = useRef({ send, connected, source, iceServers });
  latest.current = { send, connected, source, iceServers };
  const sessions = useRef(new Map<string, SenderSession>());
  const handler = useRef<(message: ServerMessage) => void>(() => {});
  const syncPreview = () => latest.current.source.setNativePreview(sessions.current.size > 0);
  const make = (id: string) => {
    const session: SenderSession = {
      id,
      pc: null,
      stream: null,
      deadline: Date.now() + PRIVATE_PREVIEW_LEASE_MS,
      closed: false,
      timer: undefined as unknown as ReturnType<typeof setInterval>,
      raf: 0,
      sourceVideo: null,
      callback: 0,
      stop: () => {},
    };
    let starting = false,
      lastTime = -1,
      lastStatsAt = 0,
      statsBusy = false,
      previousBytes: number | null = 0,
      previousFrames = 0,
      statsSource: unknown = null,
      pacedIdentity: unknown = null;
    const canvas = document.createElement('canvas');
    session.stop = () => {
      if (session.closed) return;
      session.closed = true;
      clearInterval(session.timer);
      cancelAnimationFrame(session.raf);
      session.sourceVideo?.cancelVideoFrameCallback?.(session.callback);
      session.pc?.close();
      session.stream?.getTracks().forEach((track) => track.stop());
      sessions.current.delete(id);
      syncPreview();
    };
    const fail = (reason: string) => {
      if (!session.closed)
        latest.current.send({ type: 'camera_preview_signal', previewId: id, error: reason });
      session.stop();
    };
    const draw = () => {
      if (session.closed) return;
      const input = latest.current.source.nativeSource();
      if (!input || input.video.readyState < 2 || !input.video.videoWidth || !input.video.videoHeight) return;
      const video = input.video;
      if (video.currentTime === lastTime) return;
      lastTime = video.currentTime;
      const size = Math.max(160, Math.min(960, input.width));
      if (canvas.width !== size || canvas.height !== size) {
        canvas.width = canvas.height = size;
      }
      const crop = getCenterSquareCrop(video, input.zoom);
      canvas
        .getContext('2d')
        ?.drawImage(video, crop.cropX, crop.cropY, crop.cropSize, crop.cropSize, 0, 0, size, size);
    };
    const pace = () => {
      if (session.closed) return;
      draw();
      const input = latest.current.source.nativeSource(),
        video = input?.video;
      if (video && typeof video.requestVideoFrameCallback === 'function') {
        session.sourceVideo = video;
        pacedIdentity = video.srcObject;
        session.callback = video.requestVideoFrameCallback(() => pace());
      } else session.raf = requestAnimationFrame(pace);
    };
    const start = async () => {
      if (starting || session.pc || session.closed) return;
      const input = latest.current.source.nativeSource();
      if (!input || input.video.readyState < 2 || input.video.videoWidth === 0) return;
      if (typeof RTCPeerConnection !== 'function' || typeof canvas.captureStream !== 'function') {
        fail('Livevideo ist auf diesem Kameragerät nicht verfügbar.');
        return;
      }
      starting = true;
      try {
        draw();
        session.stream = canvas.captureStream(25);
        const track = session.stream.getVideoTracks()[0];
        if (!track) throw new Error('Die Kamera stellt keinen Videokanal bereit.');
        const pc = new RTCPeerConnection({ iceServers: latest.current.iceServers });
        session.pc = pc;
        pc.addTrack(track, session.stream);
        pace();
        await pc.setLocalDescription(await pc.createOffer());
        const description = await gatheredDescription(pc);
        if (!session.closed)
          latest.current.send({ type: 'camera_preview_signal', previewId: id, description });
      } catch {
        fail('Die private Videoverbindung konnte nicht gestartet werden.');
      } finally {
        starting = false;
      }
    };
    session.timer = setInterval(() => {
      if (Date.now() > session.deadline || !latest.current.connected) {
        session.stop();
        return;
      }
      void start();
      const pc = session.pc;
      if (pc && !statsBusy && Date.now() - lastStatsAt >= 1000) {
        const input = latest.current.source.nativeSource();
        const identity = input?.video.srcObject;
        if (identity !== statsSource) {
          if (statsSource !== null) previousBytes = null;
          statsSource = identity;
          previousFrames = 0;
        }
        const epoch = latest.current.source.transmission?.getEpoch();
        statsBusy = true;
        lastStatsAt = Date.now();
        void pc
          .getStats()
          .then((report) => {
            if (session.closed || identity !== latest.current.source.nativeSource()?.video.srcObject) return;
            let bytes = 0,
              frames = 0,
              width = canvas.width,
              height = canvas.height;
            report.forEach((row) => {
              if (row.type === 'outbound-rtp' && (row.kind === 'video' || row.mediaType === 'video')) {
                bytes += Number(row.bytesSent) || 0;
                frames += Number(row.framesSent ?? row.framesEncoded) || 0;
                width = Number(row.frameWidth) || width;
                height = Number(row.frameHeight) || height;
              }
            });
            if (previousBytes === null) {
              previousBytes = bytes;
              previousFrames = frames;
              return;
            }
            const sent = bytes - previousBytes,
              pictures = frames - previousFrames;
            previousBytes = bytes;
            previousFrames = frames;
            if (sent > 0 && pictures >= 0)
              latest.current.source.transmission?.recordNativeVideo(sent, pictures, width, height, epoch);
          })
          .catch(() => {})
          .finally(() => {
            statsBusy = false;
          });
      }
      // A selected physical camera can replace the source element while the same video track lives.
      const next = latest.current.source.nativeSource()?.video;
      if (session.pc && next && (next !== session.sourceVideo || next.srcObject !== pacedIdentity)) {
        session.sourceVideo?.cancelVideoFrameCallback?.(session.callback);
        cancelAnimationFrame(session.raf);
        pace();
      }
    }, 250);
    sessions.current.set(id, session);
    syncPreview();
    void start();
    return session;
  };
  handler.current = (message) => {
    if (message.type === 'camera_preview_request') {
      const old = sessions.current.get(message.previewId);
      if (!message.active) {
        old?.stop();
        return;
      }
      if (!latest.current.connected) return;
      // A replacement is serial: never keep a second camera→owner track connection alive.
      for (const [id, session] of sessions.current) if (id !== message.previewId) session.stop();
      const session = old ?? make(message.previewId);
      session.deadline = Date.now() + PRIVATE_PREVIEW_LEASE_MS;
    } else if (message.type === 'camera_preview_signal') {
      const session = sessions.current.get(message.previewId);
      if (!session?.pc || session.closed) return;
      const signal = message as PrivateCameraPreviewSignal;
      if (signal.error) {
        session.stop();
        return;
      }
      if (signal.description?.type === 'answer')
        void session.pc.setRemoteDescription(signal.description).catch(() => session.stop());
    }
  };
  useEffect(() => {
    if (!connected) for (const session of [...sessions.current.values()]) session.stop();
  }, [connected]);
  useEffect(
    () => () => {
      for (const session of [...sessions.current.values()]) session.stop();
    },
    [],
  );
  return { handleMessage: (message: ServerMessage) => handler.current(message) };
}
