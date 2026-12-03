import { useEffect, useRef } from 'react';
import type { BoardReceiveMetrics } from '../media/boardReceiveMetrics';

/** The one connection's counters are sampled independently by each displayed view. */
export function usePrivatePreviewBytes(metrics: BoardReceiveMetrics | null | undefined, feed?: {
  sessionId: string; receivedBytes: number | null;
} | null) {
  const previous = useRef<{ metrics: BoardReceiveMetrics; sessionId: string; bytes: number } | undefined>(undefined);
  useEffect(() => {
    if (!metrics || !feed || feed.receivedBytes === null) { previous.current=undefined; return; }
    const last=previous.current;
    const bytes=feed.receivedBytes;
    if (last?.metrics===metrics && last.sessionId===feed.sessionId && bytes>=last.bytes) metrics.receive(bytes-last.bytes);
    previous.current={metrics,sessionId:feed.sessionId,bytes};
  }, [metrics,feed?.sessionId,feed?.receivedBytes]);
}
