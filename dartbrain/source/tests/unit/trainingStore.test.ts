import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  beginTrainingSample, boardPointForAnnotation, closeTrainingDatabase, finishTrainingUpload,
  readTrainingPng, readTrainingSample, recordTrainingCorrection, reserveTrainingUpload, saveTrainingSettings,
  trainingStatus, withdrawTrainingSample,
} from '../../src/server/trainingStore';
import { scoreFromBoardCoords } from '../../src/shared/scoring';
import type { DartThrow } from '../../src/shared/types';
import { makeMatch } from '../helpers';

const board = 'our-board';
const dart: DartThrow = { id: 'accepted-dart', x: 500_000, y: 500_000, score: scoreFromBoardCoords(500_000, 500_000),
  detection: { winningScorer: 'USB', winningScorerId: 'camera', winningConfidence: 0.9,
    reportingScorers: 1, expectedScorers: 1, contributingScorers: 1 } };
const match = { ...makeMatch({ players: [{ id: 'p1', name: 'Ben', boardId: 'board' }] }),
  currentVisit: { id: 'visit', playerId: 'p1', locked: false, darts: [dart] } };
const frame = { modelKey: 's_960', modelSize: 960, lensCalibration: 0,
  homography: [1e6,0,0,0,1e6,0,0,0,1], tip: [0.5,0.5] };
function chunk(type: string, data: Buffer) {
  const buf = Buffer.alloc(12 + data.length);
  buf.writeUInt32BE(data.length);
  buf.write(type, 4);
  data.copy(buf, 8);
  buf.writeUInt32BE(crc32(buf.subarray(4, -4)), buf.length - 4);
  return buf;
}
// A valid 960x960 grayscale PNG.
const header = Buffer.from('000003c0000003c00800000000', 'hex');
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
  chunk('IDAT', deflateSync(Buffer.alloc(961 * 960))), chunk('IEND', Buffer.alloc(0))]);
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dart-training-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', dir);
});
afterEach(() => {
  closeTrainingDatabase(); vi.unstubAllEnvs(); vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

describe('private training samples', () => {
  it('saves only on the configured single board, and revokes outstanding permissions immediately', () => {
    expect(beginTrainingSample(match, dart, board)).toBeNull();
    expect(trainingStatus(board).samples).toBe(0);
    expect(existsSync(join(dir, 'training.sqlite'))).toBe(false);
    saveTrainingSettings({ enabled: true }, board);
    expect(beginTrainingSample(match, dart, 'other')).toBeNull();
    expect(beginTrainingSample({ ...match, apiManaged: true }, dart, board)).toBeNull();
    expect(beginTrainingSample({ ...match, players: [...match.players, { id: 'p2', name: 'B', boardId: 'board2' }] }, dart, board)).toBeNull();
    const token = beginTrainingSample(match, dart, board)!;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    reserveTrainingUpload(token);
    expect(() => reserveTrainingUpload(token)).toThrow();
    saveTrainingSettings({ enabled: false }, board);
    expect(() => finishTrainingUpload(token, frame, png)).toThrow();
    expect(existsSync(join(dir, 'training.sqlite'))).toBe(false);
  });
  it('rejects a sample from the wrong inference and never reuses an expired upload', () => {
    saveTrainingSettings({ enabled: true }, board);
    const token = beginTrainingSample(match, dart, board)!;
    reserveTrainingUpload(token);
    expect(() => finishTrainingUpload(token, { ...frame, tip: [0.2, 0.1] }, png)).toThrow(/zusammen/);
    expect(() => reserveTrainingUpload(token)).toThrow();
    const next = beginTrainingSample(match, dart, board)!;
    vi.useFakeTimers();
    vi.advanceTimersByTime(46_000);
    expect(() => reserveTrainingUpload(next)).toThrow();
    expect(trainingStatus(board).samples).toBe(0);
  });
  it('keeps unreviewed, score corrections and explicit image coordinates distinct across restarts', () => {
    saveTrainingSettings({ enabled: true }, board);
    const token = beginTrainingSample(match, dart, board)!;
    expect(readTrainingSample(dart.id!, board)).toBeNull();
    reserveTrainingUpload(token);
    finishTrainingUpload(token, frame, png);
    expect(readTrainingSample(dart.id!, board)).toMatchObject({ reviewStatus: 'unreviewed', annotatedTip: null, corrected: null });
    expect(() => readTrainingSample(dart.id!, 'other')).toThrow();
    expect(() => readTrainingPng(dart.id!, 'other')).toThrow();
    const corrected = { ...dart, x: 520_000, score: scoreFromBoardCoords(520_000, 500_000) };
    recordTrainingCorrection(corrected, board);
    expect(readTrainingSample(dart.id!, board)).toMatchObject({ reviewStatus: 'score_corrected', annotatedTip: null });
    expect(boardPointForAnnotation(dart.id!, board, [0.52, 0.5])).toEqual([520_000, 500_000]);
    expect(() => boardPointForAnnotation(dart.id!, board, [20, 2])).toThrow();
    recordTrainingCorrection(corrected, board, [0.52, 0.5]);
    closeTrainingDatabase();
    expect(readTrainingSample(dart.id!, board)).toMatchObject({ predicted: { x: 500_000 }, corrected: { x: 520_000 },
      metadata: frame, annotatedTip: [0.52, 0.5], reviewStatus: 'tip_confirmed' });
    expect(readTrainingPng(dart.id!, board)).toEqual(png);
    expect(trainingStatus(board)).toMatchObject({ samples: 1, annotated: 1, bytes: png.length });
    const out = join(dir, 'export');
    execFileSync('python3', ['scripts/export-training.py', join(dir, 'training.sqlite'), out]);
    const exported = JSON.parse(readFileSync(join(out, 'manifest.jsonl'), 'utf8'));
    expect(exported).toMatchObject({ dartId: dart.id, annotatedTip: [0.52, 0.5], metadata: frame });
    expect(readFileSync(join(out, exported.image))).toEqual(png);
    expect(JSON.stringify(exported)).not.toContain(board);
  });
  it('joins a correction made while the selected camera was still uploading', () => {
    saveTrainingSettings({ enabled: true }, board);
    const token = beginTrainingSample(match, dart, board)!;
    reserveTrainingUpload(token);
    recordTrainingCorrection({ ...dart, x: 505_000 }, board);
    finishTrainingUpload(token, frame, png);
    expect(readTrainingSample(dart.id!, board)).toMatchObject({ reviewStatus: 'score_corrected',
      predicted: { x: 500_000 }, corrected: { x: 505_000 }, annotatedTip: null });
  });
  it('ignores damaged input bytes and prevents a withdrawn capture from being archived', () => {
    saveTrainingSettings({ enabled: true }, board);
    const token = beginTrainingSample(match, dart, board)!;
    reserveTrainingUpload(token);
    const damaged = Buffer.from(png);
    damaged[45] ^= 1;
    expect(() => finishTrainingUpload(token, frame, damaged)).toThrow(/PNG/);
    const next = beginTrainingSample(match, dart, board)!;
    reserveTrainingUpload(next);
    withdrawTrainingSample(dart.id, board);
    expect(() => finishTrainingUpload(next, frame, png)).toThrow();
    expect(trainingStatus(board).samples).toBe(0);
  });
  it('replaces oldest samples once the retention limit is reached', () => {
    saveTrainingSettings({ enabled: true }, board);
    const first = beginTrainingSample(match, dart, board)!;
    reserveTrainingUpload(first); finishTrainingUpload(first, frame, png);
    const db = new DatabaseSync(join(dir,'training.sqlite'));
    try {
      const n = trainingStatus(board).maxSamples;
      db.prepare(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<?)
        INSERT INTO samples SELECT 'old' || i,?,i,'{}','{}',X'00' FROM n`).run(n-1, board);
      const newer: DartThrow = { ...dart, id: 'next-dart' };
      const another = { ...match, currentVisit: { ...match.currentVisit, darts: [newer] } };
      const token = beginTrainingSample(another, newer, board)!;
      reserveTrainingUpload(token); finishTrainingUpload(token, frame, png);
      expect(trainingStatus(board).samples).toBe(n);
      expect(() => readTrainingSample('old1', board)).toThrow();
      expect(readTrainingSample('next-dart', board)).toMatchObject({ reviewStatus: 'unreviewed' });
      withdrawTrainingSample('next-dart', board);
      expect(trainingStatus(board).samples).toBe(n-1);
    } finally { db.close(); }
  });
});
