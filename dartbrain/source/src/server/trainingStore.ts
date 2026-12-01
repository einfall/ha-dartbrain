import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { crc32 } from 'node:zlib';
import { displayNames } from './displayNames';
import { boardBinding } from '../shared/backup';
import { BOARD_MAX } from '../shared/boardGeometry';
import { trainingImageToBoard, type TrainingFrame } from '../shared/trainingFrame';
import { boardCount, type DartThrow, type MatchState } from '../shared/types';
import type { Point2D } from '../shared/vision/types';
import { dartbrainDataDir, writePrivateJson } from './dartbrainStorage';
import { InputError } from './effectAssets';

const SETTINGS = 'training-settings.json';
const MAX_SAMPLES = 1000;
const MAX_BYTES = 512 * 1024 * 1024;
export const MAX_TRAINING_PNG = 8 * 1024 * 1024;
const UPLOAD_TTL = 45_000;
const MAX_PENDING = 64;
interface Settings { enabled: boolean; boardKey: string | null }
const off: Settings = { enabled: false, boardKey: null };
interface ScorePoint { x: number; y: number; label: string }
interface Sample {
  dartId: string; matchId: string; visitId: string; capturedAt: number;
  predicted: ScorePoint; corrected: ScorePoint | null;
  annotatedTip: Point2D | null;
  reviewStatus: 'unreviewed' | 'score_corrected' | 'tip_confirmed';
  confidence: number;
}
interface Pending { sample: Sample; boardKey: string; expires: number; uploading: boolean }
const pending = new Map<string, Pending>();
let state: { directory: string; settings: Settings; db?: DatabaseSync } | undefined;

function current() {
  const directory = dartbrainDataDir();
  if (state?.directory === directory) return state;
  closeTrainingDatabase();
  let settings = off;
  try {
    const parsed = JSON.parse(readFileSync(join(directory, SETTINGS), 'utf8')) as Partial<Settings>;
    if (typeof parsed.enabled === 'boolean' && typeof parsed.boardKey === 'string' && parsed.boardKey.length > 0)
      settings = { enabled: parsed.enabled, boardKey: parsed.boardKey };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Training image collection disabled: unreadable settings');
  }
  state = { directory, settings };
  return state;
}

export function closeTrainingDatabase(): void {
  state?.db?.close();
  state = undefined;
  pending.clear();
}

function database(create = false): DatabaseSync | undefined {
  const active = current();
  if (active.db) return active.db;
  const path = join(active.directory, 'training.sqlite');
  if (!create && !existsSync(path)) return undefined;
  mkdirSync(active.directory, { recursive: true, mode: 0o700 });
  closeSync(openSync(path, 'a', 0o600));
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout = 1500;
      CREATE TABLE IF NOT EXISTS samples (
        dartId TEXT PRIMARY KEY, boardKey TEXT NOT NULL, capturedAt INTEGER NOT NULL,
        sample TEXT NOT NULL, metadata TEXT NOT NULL, image BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS samples_oldest ON samples(capturedAt, dartId);`);
  } catch (err) { db.close(); throw err; }
  active.db = db;
  return db;
}

export function trainingRevision(): Settings { return current().settings; }

export function trainingStatus(boardKey: string | null) {
  const cfg = current().settings;
  const totals = database()?.prepare(`SELECT count(*) AS samples, coalesce(sum(length(image)),0) AS bytes,
    count(*) FILTER (WHERE json_extract(sample,'$.reviewStatus')='tip_confirmed') AS annotated FROM samples`).get();
  return { enabled: cfg.enabled, binding: boardBinding(cfg.boardKey, boardKey), names: displayNames(cfg.boardKey, boardKey), thisBoard: cfg.enabled && cfg.boardKey === boardKey,
    samples: Number(totals?.samples ?? 0), bytes: Number(totals?.bytes ?? 0), annotated: Number(totals?.annotated ?? 0),
    maxBytes: MAX_BYTES, maxSamples: MAX_SAMPLES };
}

export function saveTrainingSettings(value: unknown, boardKey: string) {
  const enabled = (value as Partial<Settings> | null)?.enabled;
  if (typeof enabled !== 'boolean') throw new InputError('Ungültige Einstellung für Trainingsbilder.');
  const active = current();
  const settings: Settings = { enabled, boardKey: boardKey || null };
  if (settings.enabled !== active.settings.enabled || settings.boardKey !== active.settings.boardKey) {
    writePrivateJson(SETTINGS, settings);
    active.settings = settings;
    pending.clear();
  }
  return trainingStatus(boardKey);
}

export function trainingEnabledFor(match: MatchState, boardKey: string | null | undefined): boolean {
  return !!boardKey && !match.apiManaged && boardCount(match.players) === 1
    && current().settings.enabled && current().settings.boardKey === boardKey;
}

function scorePoint(dart: DartThrow): ScorePoint { return { x: dart.x, y: dart.y, label: dart.score.label }; }

function prunePending(): void {
  const now = Date.now();
  for (const [key, entry] of pending) if (entry.expires <= now) pending.delete(key);
}

/** Only the winning camera receives this short-lived, single-dart bearer over its paired connection. */
export function beginTrainingSample(match: MatchState, dart: DartThrow, boardKey: string | null | undefined): string | null {
  if (!boardKey || !trainingEnabledFor(match, boardKey) || !dart.id || !dart.detection || !match.currentVisit?.id
    || !match.currentVisit.darts.some(item => item.id === dart.id)) return null;
  prunePending();
  if (pending.size >= MAX_PENDING || [...pending.values()].some(entry => entry.sample.dartId === dart.id)
    || database()?.prepare('SELECT 1 FROM samples WHERE dartId=?').get(dart.id)) return null;
  const token = randomBytes(32).toString('hex');
  const sample: Sample = { dartId: dart.id, matchId: match.id, visitId: match.currentVisit.id,
    capturedAt: Date.now(), predicted: scorePoint(dart), corrected: null, annotatedTip: null,
    confidence: dart.detection.winningConfidence, reviewStatus: 'unreviewed' };
  pending.set(token, { sample, boardKey, expires: sample.capturedAt + UPLOAD_TTL, uploading: false });
  return token;
}

function missing(): InputError { return new InputError('Für diesen Wurf ist kein Trainingsbild verfügbar.', 404); }

/** Reserve before reading a potentially large body. A revoked, expired or replayed upload is rejected. */
export function reserveTrainingUpload(token: string): void {
  prunePending();
  const item = pending.get(token);
  if (!item || item.uploading || item.boardKey !== current().settings.boardKey) throw missing();
  item.uploading = true;
}

export function dropTrainingUpload(token: string): void { pending.delete(token); }

function normalizedTip(value: unknown): value is Point2D {
  return Array.isArray(value) && value.length === 2 && value.every(n => Number.isFinite(n) && n >= 0 && n <= 1);
}

function projectedTip(tip: Point2D, metadata: TrainingFrame): Point2D {
  const projected = trainingImageToBoard(tip, metadata);
  if (!projected || !projected.every(Number.isFinite)) throw new InputError('Ungültige Bildkoordinaten.');
  return [Math.round(Math.max(0, Math.min(BOARD_MAX, projected[0]))), Math.round(Math.max(0, Math.min(BOARD_MAX, projected[1])))];
}

function isModelPng(png: Buffer, size: number): boolean {
  if (png.length < 57 || png.length > MAX_TRAINING_PNG || !png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    || png.readUInt32BE(8) !== 13 || png.toString('ascii', 12, 16) !== 'IHDR'
    || png.readUInt32BE(16) !== size || png.readUInt32BE(20) !== size) return false;
  let imageData = false;
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = png.readUInt32BE(offset);
    const end = offset + 8 + length;
    if (end + 4 > png.length || png.readUInt32BE(end) !== crc32(png.subarray(offset + 4, end))) return false;
    const type = png.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT' && length) imageData = true;
    if (type === 'IEND') return imageData && length === 0 && end + 4 === png.length;
    offset = end + 4;
  }
  return false;
}

function readFrame(raw: unknown, png: Buffer, predicted: ScorePoint): TrainingFrame {
  const frame = raw as Partial<TrainingFrame> | null;
  if (!frame || !normalizedTip(frame.tip) || !Array.isArray(frame.homography) || frame.homography.length !== 9
    || !frame.homography.every(Number.isFinite) || typeof frame.lensCalibration !== 'number' || !Number.isFinite(frame.lensCalibration)
    || (frame.modelSize !== 960 && frame.modelSize !== 1280) || frame.modelKey !== 's_' + frame.modelSize)
    throw new InputError('Die Bildgeometrie ist ungültig.');
  const metadata: TrainingFrame = { tip: frame.tip, homography: frame.homography, lensCalibration: frame.lensCalibration,
    modelSize: frame.modelSize, modelKey: frame.modelKey };
  const point = projectedTip(metadata.tip, metadata);
  if (Math.abs(predicted.x - point[0]) > 1 || Math.abs(predicted.y - point[1]) > 1)
    throw new InputError('Bild und erkannte Spitze gehören nicht zusammen.');
  if (!isModelPng(png, frame.modelSize))
    throw new InputError('Ein PNG in der ursprünglichen Modellauflösung wird benötigt.');
  return metadata;
}

export function finishTrainingUpload(token: string, raw: unknown, png: Buffer): void {
  prunePending();
  const pendingSample = pending.get(token);
  if (!pendingSample?.uploading || !current().settings.enabled || current().settings.boardKey !== pendingSample.boardKey) throw missing();
  pending.delete(token);
  const { sample, boardKey } = pendingSample;
  const metadata = readFrame(raw, png, sample.predicted);
  const db = database(true)!;
  db.exec('BEGIN IMMEDIATE');
  try {
    const totals = db.prepare('SELECT count(*) AS n,coalesce(sum(length(image)),0) AS bytes FROM samples').get()!;
    let count = Number(totals.n), bytes = Number(totals.bytes);
    if (count >= MAX_SAMPLES || bytes + png.length > MAX_BYTES) {
      const oldest = db.prepare('SELECT dartId,length(image) AS bytes FROM samples ORDER BY capturedAt,dartId').all();
      const remove = db.prepare('DELETE FROM samples WHERE dartId=?');
      for (const row of oldest) {
        if (count < MAX_SAMPLES && bytes + png.length <= MAX_BYTES) break;
        remove.run(row.dartId);
        count--; bytes -= Number(row.bytes);
      }
    }
    db.prepare('INSERT INTO samples VALUES (?,?,?,?,?,?)').run(sample.dartId, boardKey, sample.capturedAt,
      JSON.stringify(sample), JSON.stringify(metadata), png);
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
}

export function readTrainingSample(dartId: string, boardKey: string | null | undefined) {
  if (!boardKey || !current().settings.enabled || current().settings.boardKey !== boardKey) throw missing();
  const row = database()?.prepare('SELECT sample,metadata FROM samples WHERE dartId=? AND boardKey=?').get(dartId, boardKey);
  if (row) return { ...JSON.parse(String(row.sample)) as Sample, metadata: JSON.parse(String(row.metadata)) as TrainingFrame };
  prunePending();
  if ([...pending.values()].some(item => item.boardKey === boardKey && item.sample.dartId === dartId)) return null;
  throw missing();
}

export function readTrainingPng(dartId: string, boardKey: string | null): Buffer {
  if (!boardKey || !current().settings.enabled || current().settings.boardKey !== boardKey) throw missing();
  const row = database()?.prepare('SELECT image FROM samples WHERE dartId=? AND boardKey=?').get(dartId, boardKey);
  if (!row) throw missing();
  return Buffer.from(row.image as Uint8Array);
}

export function boardPointForAnnotation(dartId: string, boardKey: string | null | undefined, tip: unknown): Point2D {
  if (!normalizedTip(tip)) throw new InputError('Die Spitze muss im Originalbild liegen.');
  const sample = readTrainingSample(dartId, boardKey);
  if (!sample) throw missing();
  return projectedTip(tip, sample.metadata);
}

export function recordTrainingCorrection(dart: DartThrow, boardKey: string | null | undefined, imageTip?: Point2D): boolean {
  if (!dart.id || !boardKey || !current().settings.enabled || current().settings.boardKey !== boardKey) return false;
  const corrected = scorePoint(dart);
  function revise(sample: Sample): void {
    // A later board-only correction supersedes the former image annotation.
    sample.corrected = corrected;
    sample.annotatedTip = imageTip ?? null;
    sample.reviewStatus = imageTip ? 'tip_confirmed' : 'score_corrected';
  }
  const item = [...pending.values()].find(p => p.sample.dartId === dart.id && p.boardKey === boardKey);
  if (item) { revise(item.sample); return true; }
  const db = database();
  const row = db?.prepare('SELECT sample FROM samples WHERE dartId=? AND boardKey=?').get(dart.id, boardKey);
  if (!row || !db) return false;
  const sample = JSON.parse(String(row.sample)) as Sample;
  revise(sample);
  db.prepare('UPDATE samples SET sample=? WHERE dartId=? AND boardKey=?').run(JSON.stringify(sample), dart.id, boardKey);
  return true;
}


/** Undo withdraws the dart from this dataset too, including an upload still in flight. */
export function withdrawTrainingSample(dartId: string | undefined, boardKey: string | null | undefined): void {
  if (!dartId || !boardKey || !current().settings.enabled || current().settings.boardKey !== boardKey) return;
  for (const [token, item] of pending) {
    if (item.sample.dartId === dartId && item.boardKey === boardKey) pending.delete(token);
  }
  database()?.prepare('DELETE FROM samples WHERE dartId=? AND boardKey=?').run(dartId, boardKey);
}
