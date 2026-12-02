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
import { settleCollection } from '../../src/server/trainingCollection';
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
afterEach(async () => {
  await settleCollection();
  closeTrainingDatabase(); vi.unstubAllEnvs(); vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

describe('private training samples', async () => {
  it('saves only on the configured single board and finishes already-triggered images after a pause', async () => {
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
    await finishTrainingUpload(token, frame, png);
    expect(readTrainingSample(dart.id!,board)).not.toBeNull();
    expect(existsSync(join(dir, 'training.sqlite'))).toBe(false);
  });
  it('rejects a sample from the wrong inference and never reuses an expired upload', async () => {
    saveTrainingSettings({ enabled: true }, board);
    const token = beginTrainingSample(match, dart, board)!;
    reserveTrainingUpload(token);
    await expect(finishTrainingUpload(token, { ...frame, tip: [0.2, 0.1] }, png)).rejects.toThrow(/zusammen/);
    expect(() => reserveTrainingUpload(token)).toThrow();
    const next = beginTrainingSample(match, dart, board)!;
    vi.useFakeTimers();
    vi.advanceTimersByTime(46_000);
    expect(() => reserveTrainingUpload(next)).toThrow();
    expect(trainingStatus(board).samples).toBe(0);
  });
  it('keeps unreviewed, score corrections and explicit image coordinates distinct across restarts', async () => {
    saveTrainingSettings({ enabled: true }, board);
    const token = beginTrainingSample(match, dart, board)!;
    expect(readTrainingSample(dart.id!, board)).toBeNull();
    reserveTrainingUpload(token);
    await finishTrainingUpload(token, frame, png);
    expect(readTrainingSample(dart.id!, board)).toMatchObject({ reviewStatus: 'unreviewed', annotatedTip: null, corrected: null });
    expect(() => readTrainingSample(dart.id!, 'other')).toThrow();
    await expect(readTrainingPng(dart.id!, 'other')).rejects.toThrow();
    const corrected = { ...dart, x: 520_000, score: scoreFromBoardCoords(520_000, 500_000) };
    recordTrainingCorrection(corrected, board);
    expect(readTrainingSample(dart.id!, board)).toMatchObject({ reviewStatus: 'score_corrected', annotatedTip: null });
    expect(boardPointForAnnotation(dart.id!, board, [0.52, 0.5])).toEqual([520_000, 500_000]);
    expect(() => boardPointForAnnotation(dart.id!, board, [20, 2])).toThrow();
    recordTrainingCorrection(corrected, board, [0.52, 0.5]);
    closeTrainingDatabase();
    expect(readTrainingSample(dart.id!, board)).toMatchObject({ predicted: { x: 500_000 }, corrected: { x: 520_000 },
      metadata: frame, annotatedTip: [0.52, 0.5], reviewStatus: 'tip_confirmed' });
    expect(await readTrainingPng(dart.id!, board)).toEqual(png);
    expect(trainingStatus(board)).toMatchObject({ samples: 1, annotated: 1, bytes: png.length });
    const out = join(dir, 'export');
    execFileSync('python3', ['scripts/export-training.py', join(dir, 'training.sqlite'), out]);
    const exported = JSON.parse(readFileSync(join(out, 'manifest.jsonl'), 'utf8'));
    expect(exported).toMatchObject({version:2,throwId:dart.id,labels:[{image:[0.52,0.5],origin:'manual'}],geometry:{homography:frame.homography}});
    expect(readFileSync(join(out, exported.image))).toEqual(png);
    expect(JSON.stringify(exported)).not.toContain(board);
  });
  it('joins a correction made while the selected camera was still uploading', async () => {
    saveTrainingSettings({ enabled: true }, board);
    const token = beginTrainingSample(match, dart, board)!;
    reserveTrainingUpload(token);
    recordTrainingCorrection({ ...dart, x: 505_000 }, board);
    await finishTrainingUpload(token, frame, png);
    expect(readTrainingSample(dart.id!, board)).toMatchObject({ reviewStatus: 'score_corrected',
      predicted: { x: 500_000 }, corrected: { x: 505_000 }, annotatedTip: null });
  });
  it('ignores damaged input bytes and preserves originals when an undo excludes a training target', async () => {
    saveTrainingSettings({ enabled: true }, board);
    const token = beginTrainingSample(match, dart, board)!;
    reserveTrainingUpload(token);
    const damaged = Buffer.from(png);
    damaged[45] ^= 1;
    await expect(finishTrainingUpload(token, frame, damaged)).rejects.toThrow(/PNG/);
    const next = beginTrainingSample(match, dart, board)!;
    reserveTrainingUpload(next);
    withdrawTrainingSample(dart.id, board);
    await finishTrainingUpload(next,frame,png);
    expect(trainingStatus(board).samples).toBe(1);
    expect(await readTrainingPng(dart.id!,board)).toEqual(png);
  });
  it('retains the first original beyond the old count and byte quotas',async()=>{
    saveTrainingSettings({enabled:true},board);
    const first=beginTrainingSample(match,dart,board)!;reserveTrainingUpload(first);await finishTrainingUpload(first,frame,png);
    const database=new DatabaseSync(join(dir,'training-collections.sqlite'));
    try {
      const n=1100;
      database.prepare(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<=?)
        INSERT INTO capture_images SELECT 'old'||i,sessionId,boardKey,cameraId,'old-frame'||i,role,hash,NULL,
          json_set(json,'$.id','old'||i,'$.frameId','old-frame'||i,'$.bytes',1048576)
        FROM n,capture_images WHERE capture_images.rowid=1`).run(n);
      const newer={...dart,id:'next-dart'};
      const nextMatch={...match,currentVisit:{...match.currentVisit,darts:[newer]}};
      const token=beginTrainingSample(nextMatch,newer,board)!;reserveTrainingUpload(token);await finishTrainingUpload(token,frame,png);
      expect(trainingStatus(board).samples).toBeGreaterThan(1000);
      expect(trainingStatus(board).bytes).toBeGreaterThan(512*1024*1024);
      expect(trainingStatus(board).maxSamples).toBeNull();
      expect(await readTrainingPng(dart.id!,board)).toEqual(png);
    }finally{database.close();}
  });
});
