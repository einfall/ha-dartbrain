// Synthetic, isolated scaling check. No live data or archive files are read.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
import { checkpointLocalMatch, recoverLocalMatches } from '../src/server/localMatchStorage';
import { closeProfileDatabase, profileDatabase } from '../src/server/profiles';
import { closeCollection, collectionDatasetPreview, collectionStatus, createCollectionSession } from '../src/server/trainingCollection';
import type { CollectionImage } from '../src/shared/collection';
import type { MatchState, Visit } from '../src/shared/types';

const directory = mkdtempSync(join(tmpdir(), 'dartbrain-storage-benchmark-'));
process.env.DARTBRAIN_DATA_DIR = directory;
const measure = (run: () => void, count: number) => {
  const samples = Array.from({ length: count }, () => { const at = performance.now(); run(); return performance.now() - at; }).sort((a,b) => a-b);
  return { medianMs: +samples[Math.floor(count / 2)].toFixed(3), minMs: +samples[0].toFixed(3), maxMs: +samples.at(-1)!.toFixed(3) };
};
try {
  recoverLocalMatches(new Map());
  const visit = (n: number): Visit => ({ playerId: 'player', visitNumber: n, voided: false,
    darts: Array.from({ length: 3 }, (_, slot) => ({ id: `dart-${n}-${slot}`, x: 500000, y: 500000,
      score: { label: 'S20', points: 20, mult: 1, base: 20 } })) });
  const match: MatchState = { id: 'benchmark', localMatch: true, status: 'in_progress', players: [{ id: 'player', name: 'Benchmark' }],
    settings: { mode: 'x01', modeSettings: { startScore: 501 }, legsToWinSet: 100, setsToWinMatch: 100 },
    visits: Array.from({ length: 100 }, (_, n) => visit(5000+n)),
    legs: Array.from({ length: 50 }, (_, leg) => ({ winnerId: 'player', visits: Array.from({ length: 100 }, (_, n) => visit(leg*100+n)) })),
    currentPlayerIndex: 0, winnerId: null, createdAt: Date.now(), finishedAt: null, departed: [], rematchVotes: {}, expiresAt: Date.now()+60000 };
  checkpointLocalMatch(match, { predecessor: 'benchmark-lobby' });
  const liveRowBytes=Buffer.byteLength(String(profileDatabase().prepare('SELECT state FROM local_matches WHERE id=?').get(match.id)!.state));
  console.log(JSON.stringify({ kind: 'local-checkpoint', completedLegs: 50, historicalVisits: 5100, stateBytes: Buffer.byteLength(JSON.stringify(match)),
    liveRowBytes,
    ...measure(() => { match.expiresAt++; checkpointLocalMatch(match); }, 100) }));
  const board = 'benchmark';
  const sessions = Array.from({ length: 20 }, (_, n) => createCollectionSession(board, `Session ${n}`));
  const db = new DatabaseSync(join(directory, 'training-collections.sqlite'));
  const insert = db.prepare('INSERT INTO capture_images VALUES (?,?,?,?,?,?,?,?,?)');
  const link = db.prepare('INSERT INTO capture_links VALUES (?,?,?,0)');
  db.exec('BEGIN');
  let hashNumber=0;
  for (const session of sessions) for (let n=0;n<500;n++) {
    const id = session.id+'-'+n;
    const image = { id, sessionId: session.id, throwId: id, throwIds: [id], cameraId: 'camera', frameId: id, role: 'after', bytes: 1000,
      capturedAt: n, receivedAt: n, review: 'automatic', labels: [{ id: 'tip', image: [0.5,0.5], visibility: 'visible', excluded: false }],
      geometry: {}, predictions: [], emptyConfirmed: false } as unknown as CollectionImage;
    insert.run(id, session.id, board, 'camera', id, 'after', (++hashNumber).toString(16).padStart(64,'0'), null, JSON.stringify(image)); link.run(id,id,id);
  }
  db.exec('COMMIT'); db.close();
  // Reopen to include the populated metadata in any implementation's cache.
  closeCollection();
  console.log(JSON.stringify({ kind: 'collection-status-cold', sessions: 20, images: 10000, ...measure(() => { closeCollection(); collectionStatus(board); }, 10) }));
  console.log(JSON.stringify({ kind: 'collection-status-warm', sessions: 20, images: 10000, ...measure(() => collectionStatus(board), 50) }));
  const at = performance.now(); const preview = await collectionDatasetPreview(board, sessions.map(s=>s.id));
  console.log(JSON.stringify({ kind: 'dataset-preview', images: 10000, uniqueImages: preview.images, elapsedMs: +(performance.now()-at).toFixed(3) }));
} finally {
  closeCollection(); closeProfileDatabase(); rmSync(directory, { recursive: true, force: true });
}
