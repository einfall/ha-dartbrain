import { afterEach, describe, expect, it, vi } from 'vitest';
import { sanitizeSessionDiagnostic } from '../../src/shared/sessionDiagnostics';
import { streamSessionDiagnostics } from '../../src/client/lib/sessionDiagnostics';
import { sendSocketBestEffort } from '../../src/client/lib/ws';
import { cameraDiagnostic, cameraDiagnosticScanId } from '../../src/client/lib/cameraDiagnostics';

afterEach(() => vi.useRealTimers());

describe('session camera diagnostics', () => {
  it('records only valid confirmation frame counts alongside camera thresholds', () => {
    expect(sanitizeSessionDiagnostic({ event: 'vision.scan-start', details: {
      confirmationFrames: 2, tipThreshold: 0.8,
    } })?.details).toEqual({ confirmationFrames: 2, tipThreshold: 0.8 });
    for (const confirmationFrames of ['2', true, 0, 4, 1.5, NaN]) {
      expect(sanitizeSessionDiagnostic({ event: 'vision.scan-start', details: { confirmationFrames } })?.details).toEqual({});
    }
  });
  it('keeps bounded prediction coordinates and confidence but excludes credentials, URLs and frames', () => {
    const result = sanitizeSessionDiagnostic({ event: 'vision.scan-result', sequence: 3, details: {
      scanId: 'scan/3', located: true, ms: 73, model: 's_960',
      keypoints: [[0.1, 0.2, 0.9, 8], [0.2, NaN, 0.8, 8]],
      projectedTips: [{ x: 10, y: 20, confidence: 0.9, token: 'private' }],
      token: 'private', apiKey: 'private', image: 'data:image/png;base64,private',
      message: 'Bearer private', reason: 'https://private.example/?key=private',
    } });
    expect(result).toEqual({ event: 'vision.scan-result', sequence: 3, details: {
      scanId: 'scan/3', located: true, ms: 73, model: 's_960', message: '[redacted]',
      keypoints: [[0.1, 0.2, 0.9, 8]], keypointsCount: 2, keypointsOmitted: 1,
      projectedTipsCount: 1, projectedTipsOmitted: 0, projectedTips: [{ x: 10, y: 20, confidence: 0.9 }],
    } });
    expect(JSON.stringify(result)).not.toContain('private');
    expect(sanitizeSessionDiagnostic(result)).toEqual(result);
    expect(sanitizeSessionDiagnostic({ event: 'arbitrary.private-payload', details: {} })).toBeNull();
  });

  it('delivers asynchronous bounded batches and reports overload without delaying scans', () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const stop = streamSessionDiagnostics(send, 'game-context');
    try {
      expect(cameraDiagnosticScanId()).toMatch(/^[a-f0-9]{16}\/[1-9]\d{0,14}$/);
      for (let i = 0; i < 100; i++) cameraDiagnostic('vision.scan-decision', { scanId: 'scan/' + i, decision: 'no-new-tip' });
      expect(send).not.toHaveBeenCalled();
      vi.advanceTimersByTime(250);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0].events).toHaveLength(4);
      vi.advanceTimersByTime(5000);
      const messages = send.mock.calls.map(([message]) => message);
      expect(messages.every(message => message.type === 'scorer_diagnostic' && message.events.length <= 4)).toBe(true);
      const entries = messages.flatMap(message => message.events);
      expect(entries.find(entry => entry.event === 'capture.telemetry-dropped')?.details.dropped).toBe(36);
      expect(entries.filter(entry => entry.event === 'vision.scan-decision')).toHaveLength(64);
    } finally { stop(); }
  });

  it('discards pending events when logging context is disabled or disconnected', () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const stop = streamSessionDiagnostics(send, 'game-context');
    cameraDiagnostic('vision.scan-start', { scanId: 'old-game/1', reason: 'motion' });
    stop();
    cameraDiagnostic('vision.scan-result', { scanId: 'old-game/1', located: true });
    vi.advanceTimersByTime(1000);
    expect(send).not.toHaveBeenCalled();
    expect(cameraDiagnosticScanId()).toBeUndefined();
  });

  it('drops failed traffic without creating endless retry notices or reconnect payloads', () => {
    vi.useFakeTimers();
    const send = vi.fn().mockReturnValue(false);
    const stop = streamSessionDiagnostics(send, 'current-game');
    try {
      cameraDiagnostic('vision.scan-start', { scanId: 'old/1' });
      vi.advanceTimersByTime(10_000);
      expect(send).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      send.mockReturnValue(true);
      cameraDiagnostic('vision.scan-start', { scanId: 'new/2' });
      vi.advanceTimersByTime(250);
      expect(send.mock.calls[1][0]).toMatchObject({ type: 'scorer_diagnostic', scoringContextId: 'current-game', events: [
        { event: 'capture.telemetry-dropped', details: { dropped: 1 } }, { event: 'vision.scan-start', details: { scanId: 'new/2' } },
      ] });
    } finally { stop(); }
    const socket = { readyState: 0 as WebSocket['readyState'], bufferedAmount: 0, send: vi.fn() };
    expect(sendSocketBestEffort(socket, { event: 'offline' })).toBe(false);
    socket.readyState = 1; socket.bufferedAmount = 32769;
    expect(sendSocketBestEffort(socket, { event: 'busy' })).toBe(false);
    socket.bufferedAmount = 0;
    expect(sendSocketBestEffort(socket, { message: '界'.repeat(6000) })).toBe(false);
    expect(socket.send).not.toHaveBeenCalled();
    expect(sendSocketBestEffort(socket, { event: 'current' })).toBe(true);
    expect(socket.send).toHaveBeenCalledOnce();
    socket.send.mockImplementation(() => { throw new Error('closed'); });
    expect(sendSocketBestEffort(socket, {})).toBe(false);
  });

});
