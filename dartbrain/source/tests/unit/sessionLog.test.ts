import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeDart, makeMatch } from '../helpers';
import { addDartToMatch, correctDartInMatch } from '../../src/server/match';
import { sanitizeSessionDiagnostic } from '../../src/shared/sessionDiagnostics';
import { closeSessionLog, exportSessionLog, flushSessionLog, gameSnapshot, logMatchMutation, logMatchSession,
  logSessionEvent, pruneSessionLog, safeSessionLogDetails, sessionLogEvents, sessionLogSessions,
  sessionLogStatus, setSessionLogging } from '../../src/server/sessionLog';

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'dartbrain-session-log-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', directory);
});
afterEach(() => {
  closeSessionLog(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(directory, { recursive: true, force: true });
});

describe('durable game-session diagnostics', () => {
  it('stores the active, selected and evaluated recognition models without arbitrary log input', () => {
    const recognition = { model: 's_960', confidence: 0.96, tipDetector: 'dart_sense', tipDetectorQueried: true, tipConfidence: 0.87 };
    const telemetry = sanitizeSessionDiagnostic({ event: 'vision.scan-result', details: {
      selectedTipDetector: 'deepdarts_d1', tipDetector: 'dart_sense', tipDetectorQueried: true,
      projectedTips: [{ x: 123, y: 456, confidence: 0.96, recognition: { ...recognition, token: 'secret' } }],
      recognition: [{ ...recognition, token: 'secret' }, { ...recognition, confidence: 7 }],
      tipConfidence: -1,
    } })!;
    logSessionEvent('model-game', telemetry.event, 'camera', telemetry.details);
    expect([...exportSessionLog('model-game')][0].details).toEqual({
      selectedTipDetector: 'deepdarts_d1', tipDetector: 'dart_sense', tipDetectorQueried: true,
      projectedTips: [{ x: 123, y: 456, confidence: 0.96, recognition }], projectedTipsCount: 1, projectedTipsOmitted: 0,
      recognition: [recognition],
    });
  });

  it('preserves bounded audio phase, state and clock through sanitization, disk and export', () => {
    const event = sanitizeSessionDiagnostic({ event: 'effects.audio', details: {
      phase: 'recovery', audioState: 'running', audioClockMs: 12345, volume: 100,
      reason: 'clock-stalled', token: 'private', url: 'https://private.example/',
    } })!;
    logSessionEvent('audio-game', event.event, 'camera', event.details);
    const saved = [...exportSessionLog('audio-game')][0];
    expect(saved.details).toEqual({ phase: 'recovery', audioState: 'running', audioClockMs: 12345, volume: 100, reason: 'clock-stalled' });
    for (const invalid of [
      { phase: 'private' }, { audioState: 'unknown' }, { audioClockMs: -1 }, { audioClockMs: Infinity }, { audioClockMs: 1e13 }, { volume: 101 },
    ]) {
      expect(sanitizeSessionDiagnostic({ event: 'effects.audio', details: invalid })?.details).toEqual({});
      expect(safeSessionLogDetails(invalid)).toEqual({});
    }
  });

  it('starts enabled, retains setting and data across reopen, and stops gameplay logging when disabled', () => {
    expect(sessionLogStatus()).toMatchObject({ enabled: true, available: true, eventCount: 0 });
    const match = makeMatch(); logMatchSession(match);
    logSessionEvent(match.id, 'dart.accepted', 'game', { dartId: 'dart1', label: 'T20', points: 60 });
    flushSessionLog();
    expect(sessionLogSessions().sessions).toMatchObject([{ matchId: match.id, players: ['Alice', 'Bob'], eventCount: 2 }]);
    const disabled = setSessionLogging(false);
    logSessionEvent(match.id, 'dart.accepted', 'game', { dartId: 'ignored' });
    expect(sessionLogStatus().eventCount).toBe(disabled.eventCount);
    closeSessionLog();
    expect(sessionLogStatus()).toMatchObject({ enabled: false, available: true, eventCount: disabled.eventCount });
    expect([...exportSessionLog(match.id)].some(event => event.details.dartId === 'dart1')).toBe(true);
    expect([...exportSessionLog()].some(event => event.details.dartId === 'ignored')).toBe(false);
  });

  it('records accepted throws and the score before and after a correlated correction without private seats', () => {
    const before = makeMatch(); logMatchSession(before);
    const added = addDartToMatch(before, 'p1', makeDart('T20'));
    if (!added.success) throw new Error(added.error);
    logMatchMutation(before, added.match);
    const dart = added.match.currentVisit!.darts[0];
    const correction = correctDartInMatch(added.match, added.match.currentVisit!.id!, dart.id!, makeDart('D20'));
    if (!correction.success) throw new Error(correction.error);
    logSessionEvent(before.id, 'dart.corrected', 'game', { dartId: dart.id, before: { label: 'T20', points: 60 }, after: { label: 'D20', points: 40 } });
    logMatchMutation(added.match, correction.match, 'correction');
    const events = [...exportSessionLog(before.id)];
    expect(events.find(event => event.type === 'dart.accepted')?.details).toMatchObject({ dartId: dart.id, score: { label: 'T20', points: 60 } });
    expect(events.find(event => event.type === 'dart.corrected')?.details).toMatchObject({ dartId: dart.id, before: { label: 'T20' }, after: { label: 'D20' } });
    const change = events.filter(event => event.type === 'match.transition').at(-1)!;
    expect(change.details).toMatchObject({ before: { scores: expect.arrayContaining([{ playerId: 'p1', value: '441' }]) }, after: { scores: expect.arrayContaining([{ playerId: 'p1', value: '461' }]) } });
    expect(JSON.stringify(events)).not.toContain('sessionId');
    expect(gameSnapshot(before)).not.toHaveProperty('players.0.sessionId');
  });

  it('drops all fields outside its allowlist and never serializes credentials, URLs or image bytes', () => {
    const details = safeSessionLogDetails({ token: 'secret', password: 'secret', resumeToken: 'secret', boardKey: 'secret', sessionId: 'secret',
      png: 'data:image/png;base64,secret', frame: Buffer.from('secret'),
      reason: 'Failed https://example.com/?token=secret Bearer example-secret',
      cameraId: 'camera-1', predictions: [{ image: [0.2, 0.4], confidence: 0.9, token: 'secret' }],
      keypoints: [[0.1, 0.2, 0, 0.98]], projectedTips: [{ x: 123, y: 456, confidence: 0.8 }], keypointsOmitted: 2 });
    expect(details).toMatchObject({ cameraId: 'camera-1', predictions: [{ image: [0.2, 0.4], confidence: 0.9 }], keypointsOmitted: 2 });
    const encoded = JSON.stringify(details);
    expect(encoded).not.toContain('secret'); expect(encoded).not.toContain('https://'); expect(encoded).not.toContain('base64');
  });

  it('rejects binary values and image data even under allowed geometric and message keys', () => {
    const rawBase64 = Buffer.from('original photo bytes'.repeat(30)).toString('base64');
    const details = safeSessionLogDetails({ image: Buffer.from('private bytes'),
      before: { image: new Uint8Array([9, 8, 7]) }, after: { image: new ArrayBuffer(16) },
      message: 'data:image/png;base64,private-photo', error: rawBase64,
      predictions: [{ image: [.25, .75], confidence: .95 }] });
    expect(details).not.toHaveProperty('image');
    expect(details.before).toEqual({}); expect(details.after).toEqual({});
    expect(details.message).toBe('[redacted]'); expect(details.error).toBe('[redacted]');
    expect(details.predictions).toEqual([{ image: [.25, .75], confidence: .95 }]);
    expect(JSON.stringify(details)).not.toContain('private');
    expect(JSON.stringify(details)).not.toContain(rawBase64);
  });

  it('provides latest, older and live pages in order and exports the complete retained session', () => {
    const match = makeMatch(); logMatchSession(match);
    for (let sequence = 1; sequence <= 12; sequence++) logSessionEvent(match.id, 'vision.scan-result', 'camera', { sequence });
    const latest = sessionLogEvents({ matchId: match.id, limit: 3 });
    expect(latest.events.map(event => event.details.sequence)).toEqual([10, 11, 12]);
    expect(latest.truncated).toBe(true);
    const earlier = sessionLogEvents({ matchId: match.id, before: latest.events[0].id, limit: 3 });
    expect(earlier.events.map(event => event.details.sequence)).toEqual([7, 8, 9]);
    logSessionEvent(match.id, 'vision.scan-result', 'camera', { sequence: 13 });
    expect(sessionLogEvents({ matchId: match.id, after: latest.nextCursor }).events.map(event => event.details.sequence)).toEqual([13]);
    expect([...exportSessionLog(match.id)]).toHaveLength(14);
  });

  it('prunes old and excess log rows without touching original image files or another dataset', () => {
    writeFileSync(join(directory, 'original.png'), 'original-photo');
    const now = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(now - 31 * 86400_000);
    logMatchSession(makeMatch({ id: 'old-game' })); flushSessionLog();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    logMatchSession(makeMatch({ id: 'new-game' }));
    for (let sequence = 0; sequence < 10; sequence++) logSessionEvent('new-game', 'vision.scan-result', 'camera', { sequence, reason: 'Repeated camera diagnostic event '.repeat(20) });
    flushSessionLog(); pruneSessionLog(now, 1400);
    const all = [...exportSessionLog()];
    expect(all.length).toBeGreaterThan(0); expect(all.length).toBeLessThan(11);
    expect(all.reduce((bytes, event) => bytes + Buffer.byteLength(JSON.stringify(event.details)) + 160, 0)).toBeLessThanOrEqual(Math.floor(1400 * .85));
    expect(all.every(event => event.matchId === 'new-game')).toBe(true);
    expect(all.at(-1)?.details.sequence).toBe(9);
    expect(sessionLogSessions().sessions.map(session => session.matchId)).toEqual(['new-game']);
    expect(readFileSync(join(directory, 'original.png'), 'utf8')).toBe('original-photo');
  });

  it('exports a fixed snapshot even while new live events are appended', () => {
    for (let sequence = 0; sequence < 300; sequence++) logSessionEvent('game', 'vision.scan-result', 'camera', { sequence });
    const snapshot = exportSessionLog('game');
    expect(snapshot.next().done).toBe(false);
    logSessionEvent('game', 'vision.scan-result', 'camera', { reason: 'late event' }); flushSessionLog();
    const remaining = [...snapshot];
    expect(remaining).toHaveLength(299);
    expect(remaining.some(event => event.details.reason === 'late event')).toBe(false);
    expect([...exportSessionLog('game')]).toHaveLength(301);
  });

  it('contains write failures and exposes an unavailable status rather than breaking a throw', () => {
    const notDirectory = join(directory, 'file'); writeFileSync(notDirectory, 'file');
    vi.stubEnv('DARTBRAIN_DATA_DIR', notDirectory);
    expect(() => logSessionEvent('game', 'dart.accepted', 'game', { points: 60 })).not.toThrow();
    expect(sessionLogStatus()).toMatchObject({ available: false, enabled: true });
  });

  it('resumes automatically after a failed transaction, preserving queued events and declaring a gap', async () => {
    vi.useFakeTimers();
    expect(sessionLogStatus()).toMatchObject({ available: true, enabled: true });
    const db = new DatabaseSync(join(directory, 'session-logs.sqlite'));
    try {
      db.exec(`CREATE TRIGGER pause_events BEFORE INSERT ON log_events
        BEGIN SELECT RAISE(ABORT, 'storage unavailable'); END`);
      logMatchSession(makeMatch({ id: 'recoverable' }));
      await vi.advanceTimersByTimeAsync(25);
      expect(sessionLogStatus()).toMatchObject({ available: false, enabled: true, eventCount: 0 });
      for (let sequence = 1; sequence <= 2001; sequence++) {
        logSessionEvent('recoverable', 'vision.scan-result', 'camera', { sequence });
      }
      db.exec('DROP TRIGGER pause_events');
      await vi.advanceTimersByTimeAsync(250);
      expect(sessionLogStatus()).toMatchObject({ available: true, eventCount: 2001, droppedEvents: 2 });
      const all = [...exportSessionLog()];
      expect(all[0]).toMatchObject({ type: 'match.started', matchId: 'recoverable' });
      expect(all.at(-2)?.details.sequence).toBe(1999);
      expect(all.at(-1)).toMatchObject({ type: 'logging.events-dropped', details: { dropped: 2 } });
      expect(sessionLogSessions().sessions[0]).toMatchObject({ matchId: 'recoverable', eventCount: 2000 });
      logSessionEvent('recoverable', 'vision.scan-result', 'camera', { sequence: 2002 });
      await vi.advanceTimersByTimeAsync(25);
      expect([...exportSessionLog('recoverable')].at(-1)?.details.sequence).toBe(2002);
    } finally { db.close(); }
  });
});
