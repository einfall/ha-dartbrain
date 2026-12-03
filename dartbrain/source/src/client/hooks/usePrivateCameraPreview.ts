import { useEffect, useRef, useState } from 'react';
import type { ServerMessage } from '../../shared/protocol';
import type { IceServerConfig } from '../../shared/media';
import { createVideoFeedId } from '../../shared/media';
import { gatheredDescription } from '../media/privateCameraPeer';

export interface PrivateCameraPreviewFeed {
  sessionId: string;
  stream: MediaStream | null;
  status: 'connecting' | 'live' | 'stalled' | 'unavailable';
  lastFrameAt: number | null;
  receivedBytes: number | null;
  /** Called only when a consumer's real video element has presented a frame. */
  reportPresentedFrame: () => void;
}
interface Session {
  deviceId: string;
  id: string;
  pc: RTCPeerConnection;
  feed: PrivateCameraPreviewFeed;
  closed: boolean;
  createdAt: number;
  lastRenew: number;
  lastStats: number;
  lastReceivedFrames: number;
  lastReceivedAt: number | null;
  statsBusy: boolean;
  negotiating: boolean;
  close: (notify: boolean) => void;
}
export function usePrivateCameraPreview({
  send,
  connected,
  targets,
  iceServers = [],
}: {
  send: (message: object) => void;
  connected: boolean;
  targets: readonly string[];
  iceServers?: IceServerConfig[];
}) {
  const [feeds, setFeeds] = useState<Record<string, PrivateCameraPreviewFeed>>({});
  const sessions = useRef(new Map<string, Session>());
  const retryAfter = useRef(new Map<string, number>());
  const current = useRef({ send, connected, iceServers });
  current.current = { send, connected, iceServers };
  const desired = useRef(new Set(targets));
  desired.current = new Set(targets);
  const targetKey = [...new Set(targets)].sort().join(',');
  const publish = (s: Session) => {
    if (!s.closed) setFeeds((all) => ({ ...all, [s.deviceId]: { ...s.feed } }));
  };
  const make = (deviceId: string) => {
    if (Date.now() < (retryAfter.current.get(deviceId) ?? 0)) return;
    const id = createVideoFeedId();
    const unavailable = () => {
      // A browser can expose WebRTC but refuse a new connection (policy/resources/configuration).
      // Keep JPEG usable and pace retries just like stalled ICE, rather than crashing the effect.
      retryAfter.current.set(deviceId, Date.now() + 9000);
      setFeeds((all) => ({
        ...all,
        [deviceId]: {
          sessionId: id,
          stream: null,
          status: 'unavailable',
          lastFrameAt: null,
          receivedBytes: null,
          reportPresentedFrame: () => {},
        },
      }));
    };
    if (typeof RTCPeerConnection !== 'function') { unavailable(); return; }
    let pc: RTCPeerConnection;
    try { pc = new RTCPeerConnection({ iceServers: current.current.iceServers }); }
    catch { unavailable(); return; }
    retryAfter.current.delete(deviceId);
    const s: Session = {
      deviceId,
      id,
      pc,
      feed: {
        sessionId: id,
        stream: null,
        status: 'connecting',
        lastFrameAt: null,
        receivedBytes: null,
        reportPresentedFrame: () => {},
      },
      closed: false,
      createdAt: Date.now(),
      lastRenew: Date.now(),
      lastStats: 0,
      lastReceivedFrames: 0,
      lastReceivedAt: null,
      statsBusy: false,
      negotiating: false,
      close: () => {},
    };
    s.feed.reportPresentedFrame = () => {
      if (s.closed || sessions.current.get(deviceId) !== s) return;
      const changed = s.feed.status !== 'live';
      s.feed.lastFrameAt = Date.now();
      s.feed.status = 'live';
      if (changed) publish(s);
    };
    s.close = (notify) => {
      if (s.closed) return;
      s.closed = true;
      if (notify && current.current.connected)
        current.current.send({ type: 'camera_preview_stop', deviceId, previewId: id });
      pc.close();
      // Receiver tracks belong to this preview PC, never to the source camera's inference runtime.
      s.feed.stream?.getTracks().forEach((track) => track.stop());
      if (sessions.current.get(deviceId) === s) sessions.current.delete(deviceId);
    };
    pc.ontrack = (event) => {
      if (s.closed || event.track.kind !== 'video') return;
      s.feed.stream = event.streams[0] ?? new MediaStream([event.track]);
      publish(s);
    };
    pc.onconnectionstatechange = () => {
      if (s.closed) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        s.feed.status = 'stalled';
        publish(s);
      }
    };
    sessions.current.set(deviceId, s);
    publish(s);
    current.current.send({ type: 'camera_preview_start', deviceId, previewId: id });
    return s;
  };
  const handleRef = useRef<(message: ServerMessage) => void>(() => {});
  handleRef.current = (message) => {
    if (message.type !== 'camera_preview_signal') return;
    const s = sessions.current.get(message.deviceId);
    if (!s || s.closed || s.id !== message.previewId) return;
    if (message.error) {
      s.feed.status = 'unavailable';
      publish(s);
      return;
    }
    if (message.description?.type !== 'offer' || s.negotiating) return;
    s.negotiating = true;
    void (async () => {
      try {
        await s.pc.setRemoteDescription(message.description!);
        if (s.closed) return;
        await s.pc.setLocalDescription(await s.pc.createAnswer());
        const description = await gatheredDescription(s.pc);
        if (!s.closed) current.current.send({ type: 'camera_preview_signal', previewId: s.id, description });
      } catch {
        if (!s.closed) {
          s.feed.status = 'unavailable';
          publish(s);
        }
      } finally {
        s.negotiating = false;
      }
    })();
  };
  useEffect(() => {
    for (const [id, s] of sessions.current) if (!connected || !desired.current.has(id)) s.close(true);
    for (const id of retryAfter.current.keys()) if (!connected || !desired.current.has(id)) retryAfter.current.delete(id);
    setFeeds((all) =>
      Object.fromEntries(Object.entries(all).filter(([id]) => connected && desired.current.has(id))),
    );
    if (!connected) return;
    for (const id of targetKey.split(',').filter(Boolean)) if (!sessions.current.has(id)) make(id);
    const timer = setInterval(() => {
      const now = Date.now();
      for (const id of desired.current) {
        let s = sessions.current.get(id);
        if (!s) {
          make(id);
          continue;
        }
        if (now - s.lastRenew >= 4000) {
          s.lastRenew = now;
          current.current.send({ type: 'camera_preview_start', deviceId: id, previewId: s.id });
        }
        const age = s.feed.lastFrameAt === null ? now - s.createdAt : now - s.feed.lastFrameAt;
        if (age >= 3000 && s.feed.status === 'live') s.feed.status = 'stalled';
        // JPEG takes over immediately on staleness. A serial, bounded retry repairs failed ICE and
        // cameras that were off when the user selected them, without a second simultaneous stream.
        const transportAge = now - (s.lastReceivedAt ?? s.createdAt);
        // Frozen calibration intentionally stops visible presentation. Incoming RTP can keep that
        // same peer healthy, but cannot suppress JPEG or claim a displayed live picture by itself.
        if (transportAge >= 9000 && !s.negotiating) {
          s.close(true);
          s = make(id);
          if (!s) continue;
        }
        if (!s.statsBusy && now - s.lastStats >= 1000) {
          s.statsBusy = true;
          s.lastStats = now;
          const active = s;
          void s.pc
            .getStats()
            .then((report) => {
              if (active.closed) return;
              let bytes = 0,
                frames = 0,
                found = false;
              report.forEach((row) => {
                if (row.type === 'inbound-rtp' && (row.kind === 'video' || row.mediaType === 'video')) {
                  found = true;
                  bytes += Number(row.bytesReceived) || 0;
                  frames += Number(row.framesReceived ?? row.framesDecoded) || 0;
                }
              });
              if (found) active.feed.receivedBytes = bytes;
              if (frames > active.lastReceivedFrames) {
                active.lastReceivedFrames = frames;
                active.lastReceivedAt = Date.now();
              }
            })
            .catch(() => {})
            .finally(() => {
              active.statsBusy = false;
              publish(active);
            });
        }
        publish(s);
      }
    }, 500);
    return () => clearInterval(timer);
    // The set of consumers, not component identities or newly allocated ICE arrays, owns demand.
  }, [connected, targetKey]);
  useEffect(
    () => () => {
      for (const s of [...sessions.current.values()]) s.close(true);
    },
    [],
  );
  return { feeds, handleMessage: (message: ServerMessage) => handleRef.current(message) };
}
