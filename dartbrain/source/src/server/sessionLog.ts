import { closeSync, mkdirSync, openSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dartbrainDataDir, dartbrainEnv } from './dartbrainPaths';
import type { DartThrow, MatchState } from '../shared/types';
import { textOf } from '../shared/types';
import { isRecognitionConfidence, sanitizeRecognitionDetails, validTipDetector } from '../shared/vision/detectorSettings';
import { viewOf } from './match';
import { addedDartHits, finalizedVisitEvent } from '../shared/dartEvents';
import type { SessionLogEvent, SessionLogEvents, SessionLogSession, SessionLogSessions, SessionLogSource, SessionLogStatus } from '../shared/sessionLog';

export const SESSION_LOG_RETENTION_DAYS = 30;
export const SESSION_LOG_MAX_BYTES = 100 * 1024 * 1024;
const MAX_EVENT_BYTES = 12 * 1024;
const MAX_QUEUE = 2000;
const INITIAL_RETRY_MS = 250;
const MAX_RETRY_MS = 5000;
const ID = /^[A-Za-z0-9_.:-]{1,120}$/;
const TYPE = /^[a-z][a-z0-9.-]{0,79}$/;
const ALLOWED = new Set(`reason error message state status active available changed enabled source matchId playerId playerName players name mode createdAt finishedAt winnerId currentPlayerId currentPlayerIndex leg legs visit visits visitId visitNumber dart dartId dartNumber throwId camera cameraId cameraName cameraState cameraCount cameras expected reporting contributing confidence winningConfidence winningScorer winningScorerId expectedScorers reportingScorers contributingScorers detection originalTip x y image board point score label points number ring base mult corrected tipConfirmed unfilled enteredSlot before after darts scores value totalPoints total_points credited_points voided voidReason void_reason legFinished matchFinished leg_finished match_finished frameId captureId imageId imageIds collectionSessionId role capturedAt bytes model modelKey modelSize modelVersion recognition tipDetector selectedTipDetector activeTipDetector tipDetectorQueried tipConfidence homography lensCalibration predictions tipIndex selectedForScore count tips scanId scanIds sequence elapsedMs ms closeReason reports emptyCameras activeCameras trackedDarts waitingForClear playerPosition locked requiredDarts pending success step decision rejected accepted duplicate online width height size outcome timestamp queued dropped from to calibrating hasFreshBoardFit readyState videoTime cameraSession boardThreshold tipThreshold confirmationFrames digitalZoom located geometrySource geometryConfirmed failure accelerator preprocessMode confidentBoardPoints emptyBoardVerified constraint rings lens scoring quietMs quietFrames keypoints tipKeypointsAfterDedup projectedTips previousScanId omitted omittedKeypoints omittedTips keypointsOmitted tipsOmitted keypointsCount tipKeypointsAfterDedupCount projectedTipsCount keypointsOmitted tipKeypointsAfterDedupOmitted projectedTipsOmitted tipKeypointsCount tipKeypointsOmitted`.split(' '));

/** A second boundary even for internal call sites: only these fields can ever reach disk/export. */
export function safeSessionLogDetails(input: unknown, depth = 0): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || depth > 5) return {};
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input).slice(0, 100)) {
    if (!ALLOWED.has(key) && !['phase', 'audioState', 'audioClockMs', 'volume'].includes(key)) continue;
    if (key === 'phase' && !['state', 'unlock', 'started', 'skipped', 'error', 'recovery', 'finished'].includes(String(value))) continue;
    if (key === 'audioState' && !['running', 'suspended', 'closed', 'interrupted'].includes(String(value))) continue;
    if (key === 'audioClockMs' && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e12)) continue;
    if (key === 'volume' && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100)) continue;
    if (key === 'recognition') {
      const models = sanitizeRecognitionDetails(value);
      if (models) result[key] = models;
      continue;
    }
    if ((key === 'tipDetector' || key === 'selectedTipDetector' || key === 'activeTipDetector') && !validTipDetector(value)) continue;
    if (key === 'tipDetectorQueried' && typeof value !== 'boolean') continue;
    if (key === 'tipConfidence' && !isRecognitionConfidence(value)) continue;
    const safe = cleanValue(value, depth + 1);
    if (safe !== undefined) result[key] = safe;
  }
  return result;
}
function cleanValue(value: unknown, depth: number): unknown {
  if (depth > 6) return undefined;
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return undefined;
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    if (/data:|base64[,;:]/i.test(value) || (value.length > 120 && /^[A-Za-z0-9+/_=-]+$/.test(value))) return '[redacted]';
    return value.slice(0, 512)
      .replace(/https?:\/\/[^\s]+|(?:Bearer\s+|(?:token|password|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '[redacted]');
  }
  if (Array.isArray(value)) return value.slice(0, 32).map(item => cleanValue(item, depth + 1)).filter(item => item !== undefined);
  if (typeof value === 'object') return safeSessionLogDetails(value, depth);
  return undefined;
}

interface Queued { at: number; matchId: string | null; type: string; source: SessionLogSource; details: Record<string, unknown>; }
let connection: { path: string; db: DatabaseSync } | undefined;
let enabled: boolean | undefined;
let failure: string | undefined;
let dropped = 0;
let unreportedDrops = 0;
let queue: Queued[] = [];
let pendingSessions = new Map<string, { startedAt: number; players: string[]; mode: string; status: string }>();
let timer: ReturnType<typeof setTimeout> | undefined;
let nextWriteAt = 0;
let retryDelay = INITIAL_RETRY_MS;
let sweepAt = 0;

function clearFlushTimer(): void {
  if (timer) clearTimeout(timer);
  timer = undefined;
}

function resetLogStorage(): void {
  clearFlushTimer();
  connection?.db.close();
  connection = undefined;
  enabled = failure = undefined;
  queue = [];
  pendingSessions.clear();
  sweepAt = dropped = unreportedDrops = nextWriteAt = 0;
  retryDelay = INITIAL_RETRY_MS;
}

export function closeSessionLog(): void {
  flushPending(true);
  resetLogStorage();
}
function database(): DatabaseSync {
  const path = join(dartbrainDataDir(), 'session-logs.sqlite');
  if (connection?.path === path) return connection.db;
  if (connection) resetLogStorage();
  mkdirSync(dartbrainDataDir(), { recursive: true, mode: 0o700 });
  closeSync(openSync(path, 'a', 0o600));
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout=100; PRAGMA auto_vacuum=INCREMENTAL; PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=256;
      CREATE TABLE IF NOT EXISTS log_settings(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL);
      INSERT OR IGNORE INTO log_settings VALUES(1,1);
      CREATE TABLE IF NOT EXISTS log_sessions(matchId TEXT PRIMARY KEY,startedAt INTEGER NOT NULL,lastEventAt INTEGER NOT NULL,players TEXT NOT NULL,mode TEXT NOT NULL,status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS log_events(id INTEGER PRIMARY KEY AUTOINCREMENT,at INTEGER NOT NULL,matchId TEXT,type TEXT NOT NULL,source TEXT NOT NULL,details TEXT NOT NULL,bytes INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS log_match_events ON log_events(matchId,id);
      CREATE INDEX IF NOT EXISTS log_event_time ON log_events(at);`);
    enabled = Boolean((db.prepare('SELECT enabled FROM log_settings WHERE id=1').get() as { enabled: number }).enabled);
    connection = { path, db };
    if (!queue.length && !unreportedDrops) resetWriteRetry();
    return db;
  } catch (error) { db.close(); throw error; }
}
function unavailable(): void { failure = 'Protokoll konnte nicht dauerhaft gespeichert werden. Speicherplatz und Datenverzeichnis prüfen.'; }
function deferWrite(): void {
  unavailable();
  nextWriteAt = Date.now() + retryDelay;
  retryDelay = Math.min(MAX_RETRY_MS, retryDelay * 2);
}
function resetWriteRetry(): void {
  failure = undefined;
  nextWriteAt = 0;
  retryDelay = INITIAL_RETRY_MS;
}

export function sessionLoggingEnabled(): boolean {
  // Unit helpers that never configured storage must not write diagnostic data into the checkout.
  if (process.env.NODE_ENV === 'test' && !dartbrainEnv('DATA_DIR')) return false;
  try { if (connection || nextWriteAt <= Date.now()) database(); }
  catch { deferWrite(); }
  return enabled === true;
}
let stopHooksInstalled = false;
export function initializeSessionLog(): void {
  const logging = sessionLoggingEnabled();
  logSessionEvent(null, 'logging.started', 'system', { enabled: logging });
  if (stopHooksInstalled) return;
  stopHooksInstalled = true;
  process.once('exit', () => flushPending(true));
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    const onSignal = () => {
      flushPending(true);
      process.removeListener(signal, onSignal);
      if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
    };
    process.on(signal, onSignal);
  }
}

function scheduleFlush(): void {
  if (!queue.length && !unreportedDrops) return;
  timer ??= setTimeout(() => { timer = undefined; flushSessionLog(); }, Math.max(25, nextWriteAt - Date.now())).unref();
}

export function logSessionEvent(matchId: string | null | undefined, type: string, source: SessionLogSource, details: unknown = {}): boolean {
  try {
    if (!sessionLoggingEnabled() || !TYPE.test(type) || (matchId != null && !ID.test(matchId))) return false;
    if (queue.length >= MAX_QUEUE) {
      dropped++;
      unreportedDrops++;
      return false;
    }
    let safe = safeSessionLogDetails(details);
    if (Buffer.byteLength(JSON.stringify(safe)) > MAX_EVENT_BYTES) safe = { reason: 'Ereignisdetails überschreiten die Protokollgrenze', count: Object.keys(safe).length };
    queue.push({ at: Date.now(), matchId: matchId ?? null, type, source, details: safe });
    scheduleFlush();
    return true;
  } catch { unavailable(); return false; }
}

/** Runs in a later task, separately from camera acceptance. Reads explicitly flush for a fresh UI. */
export function flushSessionLog(): void {
  flushPending();
}

function flushPending(force = false): void {
  if (!queue.length && !unreportedDrops) return;
  if (!force && Date.now() < nextWriteAt) {
    scheduleFlush();
    return;
  }
  clearFlushTimer();
  try {
    const db = database();
    db.exec('BEGIN IMMEDIATE');
    try {
      const summary = db.prepare(`INSERT INTO log_sessions VALUES(?,?,?,?,?,?) ON CONFLICT(matchId) DO UPDATE SET lastEventAt=excluded.lastEventAt,players=excluded.players,mode=excluded.mode,status=excluded.status`);
      for (const [id, row] of pendingSessions) summary.run(id, row.startedAt, Date.now(), JSON.stringify(row.players), row.mode, row.status);
      const insert = db.prepare('INSERT INTO log_events(at,matchId,type,source,details,bytes) VALUES(?,?,?,?,?,?)');
      const update = db.prepare('UPDATE log_sessions SET lastEventAt=? WHERE matchId=?');
      for (const item of queue) {
        const body = JSON.stringify(item.details);
        insert.run(item.at, item.matchId, item.type, item.source, body, Buffer.byteLength(body) + 160);
        if (item.matchId) update.run(item.at, item.matchId);
      }
      if (unreportedDrops) {
        const body = JSON.stringify({ dropped: unreportedDrops, reason: 'Warteschlange voll' });
        insert.run(Date.now(), null, 'logging.events-dropped', 'system', body, Buffer.byteLength(body) + 160);
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    queue = [];
    pendingSessions.clear();
    unreportedDrops = 0;
    resetWriteRetry();
  } catch {
    deferWrite();
    scheduleFlush();
    return;
  }
  try { if (Date.now() - sweepAt > 60_000) pruneSessionLog(); }
  catch { unavailable(); }
}

/** Age and size are independent upper limits. Original images live in their own existing archive. */
export function pruneSessionLog(now = Date.now(), maxBytes = SESSION_LOG_MAX_BYTES): void {
  const db = database(); sweepAt = now;
  db.prepare('DELETE FROM log_events WHERE at < ?').run(now - SESSION_LOG_RETENTION_DAYS * 86400_000);
  let bytes = Number((db.prepare('SELECT coalesce(sum(bytes),0) AS bytes FROM log_events').get() as { bytes: number }).bytes);
  // Leave room for SQLite indexes/pages/WAL so disk use stays bounded too.
  const target = Math.floor(maxBytes * 0.85);
  while (bytes > target) {
    const oldest = db.prepare('SELECT id,bytes FROM log_events ORDER BY id LIMIT 250').all() as { id: number; bytes: number }[];
    if (!oldest.length) break;
    let last = oldest[0].id;
    for (const row of oldest) { bytes -= row.bytes; last = row.id; if (bytes <= target) break; }
    db.prepare('DELETE FROM log_events WHERE id <= ?').run(last);
  }
  db.exec('DELETE FROM log_sessions WHERE matchId NOT IN (SELECT DISTINCT matchId FROM log_events WHERE matchId IS NOT NULL); PRAGMA incremental_vacuum(256);');
}

export function setSessionLogging(value: boolean): SessionLogStatus {
  flushPending(true);
  const db = database();
  db.prepare('UPDATE log_settings SET enabled=? WHERE id=1').run(value ? 1 : 0); enabled = value; failure = undefined;
  // The control transition is auditable even though subsequent gameplay is intentionally off.
  db.prepare('INSERT INTO log_events(at,matchId,type,source,details,bytes) VALUES(?,NULL,?,?,?,?)')
    .run(Date.now(), 'logging.changed', 'system', JSON.stringify({ enabled: value }), 180);
  return sessionLogStatus();
}
export function sessionLogStatus(): SessionLogStatus {
  try {
    flushSessionLog(); const db = database();
    const count = db.prepare('SELECT count(*) AS events,(SELECT count(*) FROM log_sessions) AS sessions FROM log_events').get() as { events: number; sessions: number };
    let bytes = 0;
    for (const suffix of ['', '-wal', '-shm']) try { bytes += statSync(connection!.path + suffix).size; } catch { /* Optional SQLite companions. */ }
    return { enabled: enabled === true, available: !failure, ...(failure && { error: failure }),
      retentionDays: SESSION_LOG_RETENTION_DAYS, maxBytes: SESSION_LOG_MAX_BYTES, bytes,
      eventCount: count.events, sessionCount: count.sessions, droppedEvents: dropped };
  } catch {
    unavailable(); return { enabled: enabled ?? true, available: false, error: failure, retentionDays: SESSION_LOG_RETENTION_DAYS,
      maxBytes: SESSION_LOG_MAX_BYTES, bytes: 0, eventCount: 0, sessionCount: 0, droppedEvents: dropped };
  }
}

function sessionRow(row: { matchId: string; startedAt: number; lastEventAt: number; players: string; mode: string; status: string; eventCount: number }): SessionLogSession {
  return { ...row, players: JSON.parse(row.players) as string[] };
}
export function sessionLogSessions(): SessionLogSessions {
  flushSessionLog();
  const rows = database().prepare(`SELECT s.*,count(e.id) AS eventCount FROM log_sessions s JOIN log_events e ON e.matchId=s.matchId
    GROUP BY s.matchId ORDER BY s.lastEventAt DESC LIMIT 501`).all() as unknown as Parameters<typeof sessionRow>[0][];
  return { sessions: rows.slice(0, 500).map(sessionRow), truncated: rows.length > 500 };
}
export function sessionLogEvents(options: { matchId?: string; after?: number; before?: number; limit?: number } = {}): SessionLogEvents {
  flushSessionLog(); const db = database(); const limit = Math.max(1, Math.min(500, options.limit ?? 200));
  const params: (number | string)[] = [];
  const conditions: string[] = [];
  if (options.matchId) { conditions.push('matchId=?'); params.push(options.matchId); }
  if (options.before) { conditions.push('id<?'); params.push(options.before); }
  else if (options.after) { conditions.push('id>?'); params.push(options.after); }
  const descending = !!options.before || !options.after;
  const rows = db.prepare(`SELECT id,at,matchId,type,source,details FROM log_events ${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''}
    ORDER BY id ${descending ? 'DESC' : 'ASC'} LIMIT ?`).all(...params, limit + 1) as unknown as (Omit<SessionLogEvent, 'details'> & { details: string })[];
  const truncated = rows.length > limit;
  const selected = rows.slice(0, limit); if (descending) selected.reverse();
  const events = selected.map(row => ({ ...row, details: JSON.parse(row.details) as Record<string, unknown> }));
  return { events, nextCursor: events.at(-1)?.id ?? options.after ?? 0, truncated };
}
export function* exportSessionLog(matchId?: string): Generator<SessionLogEvent> {
  flushSessionLog(); let cursor = 0; const db = database();
  const cutoff = Number((db.prepare('SELECT coalesce(max(id),0) AS id FROM log_events').get() as { id: number }).id);
  for (;;) {
    const rows = db.prepare(`SELECT id,at,matchId,type,source,details FROM log_events WHERE id>? AND id<=? ${matchId ? 'AND matchId=?' : ''} ORDER BY id LIMIT 200`)
      .all(...(matchId ? [cursor, cutoff, matchId] : [cursor, cutoff])) as unknown as (Omit<SessionLogEvent, 'details'> & { details: string })[];
    if (!rows.length) return;
    for (const row of rows) { cursor = row.id; yield { ...row, details: JSON.parse(row.details) as Record<string, unknown> }; }
  }
}

export function logMatchSession(match: MatchState, type = 'match.started'): void {
  try {
    if (!sessionLoggingEnabled()) return;
    if (logSessionEvent(match.id, type, 'game', { after: gameSnapshot(match) })) {
      pendingSessions.set(match.id, { startedAt: match.createdAt, players: match.players.map(player => String(player.name).slice(0, 80)), mode: match.settings.mode, status: match.status });
    }
  } catch { unavailable(); }
}
function safeDart(dart: DartThrow) {
  const d = dart.detection;
  return { dartId: dart.id, x: dart.x, y: dart.y, score: { label: dart.score.label, points: dart.score.points, base: dart.score.base, mult: dart.score.mult },
    corrected: dart.corrected === true, tipConfirmed: dart.tipConfirmed === true, unfilled: dart.unfilled === true,
    ...(d && { detection: { expectedScorers: d.expectedScorers, reportingScorers: d.reportingScorers, contributingScorers: d.contributingScorers,
      winningScorer: d.winningScorer, winningScorerId: d.winningScorerId, confidence: d.winningConfidence, recognition: d.recognition, originalTip: d.originalTip } }) };
}
export function gameSnapshot(match: MatchState): Record<string, unknown> {
  let scores: { playerId: string; value: string }[] = [];
  try { scores = Object.entries(viewOf(match).playerScores).map(([playerId, value]) => ({ playerId, value: textOf(value) })); } catch { /* A missing plugin cannot break logging. */ }
  return { mode: match.settings.mode, status: match.status, createdAt: match.createdAt, finishedAt: match.finishedAt,
    players: match.players.map(player => ({ playerId: player.id, name: player.name })), currentPlayerId: match.players[match.currentPlayerIndex]?.id,
    leg: match.legs.length + 1, visits: match.visits.length, visitId: match.currentVisit?.id,
    darts: match.currentVisit?.darts.map(safeDart) ?? [], scores, winnerId: match.winnerId };
}
export function logMatchMutation(before: MatchState, after: MatchState, reason?: string): void {
  try {
    if (!sessionLoggingEnabled()) return;
    logMatchSession(after, after.status === 'finished' && before.status !== 'finished' ? 'match.finished' : 'match.changed');
    logSessionEvent(after.id, 'match.transition', 'game', { reason, before: gameSnapshot(before), after: gameSnapshot(after) });
    for (const hit of addedDartHits(before, after)) {
      const dart = after.currentVisit?.darts.find(candidate => candidate.id === hit.dart_id);
      logSessionEvent(after.id, 'dart.accepted', hit.source === 'camera' ? 'camera' : 'game', {
        dartId: hit.dart_id, playerId: hit.player_id, dartNumber: hit.dart_number, source: hit.source, ...dart && safeDart(dart),
      });
    }
    const visit = finalizedVisitEvent(before, after);
    if (visit) logSessionEvent(after.id, 'visit.submitted', 'game', {
      visitId: visit.visit_id, playerId: visit.player_id, visitNumber: visit.visit_number, leg: visit.leg_number,
      totalPoints: visit.total_points, voided: visit.voided, reason: visit.void_reason, legFinished: visit.leg_finished, matchFinished: visit.match_finished,
      darts: visit.darts.map(dart => ({ dartId: dart.dart_id, label: dart.label, points: dart.points, credited_points: dart.credited_points, corrected: dart.corrected })),
    });
  } catch { unavailable(); }
}
