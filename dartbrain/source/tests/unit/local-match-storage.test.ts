import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { makeMatch } from '../helpers';
import { grantSeat, heldSeat } from '../../src/server/seats';
import { checkpointLocalMatch, recoverLocalMatches } from '../../src/server/localMatchStorage';
import { profileDatabase, profileHistory, closeProfileDatabase, saveProfile } from '../../src/server/profiles';
import { registerClient, removeClient, handleClientLeave } from '../../src/server/wsHandler';
import { getMatch, restoreLocalMatches, deleteMatch } from '../../src/server/store';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dartbrain-match-recovery-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', dir);
  restoreLocalMatches();
});
afterEach(() => {
  closeProfileDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

it('replays an unarchived winning result exactly once, then prunes expired summaries', () => {
  const profile = saveProfile({ name: 'Mara', avatarId: null });
  const match = makeMatch({ id: 'winning', localMatch: true, finishedAt: Date.now(), status: 'finished', winnerId: 'p1' });
  match.players[0].profileId = profile.id;
  checkpointLocalMatch(match, { predecessor: 'old-lobby' });
  expect(profileHistory(profile.id).matches).toHaveLength(0);
  recoverLocalMatches(new Map());
  recoverLocalMatches(new Map());
  expect(profileHistory(profile.id).matches).toHaveLength(1);
  expect(profileHistory(profile.id).matches[0]).toMatchObject({ matchId: match.id, won: true });
  checkpointLocalMatch({ ...match, expiresAt: 0 });
  const recovered = new Map();
  recoverLocalMatches(recovered);
  expect(recovered.size).toBe(0);
  expect(profileDatabase().prepare('SELECT id FROM local_matches').all()).toEqual([]);
  expect(profileHistory(profile.id).matches).toHaveLength(1);
});

it('keeps the game and its seat intact when leaving cannot be durably recorded', () => {
  const match = makeMatch({ id: 'open-game', localMatch: true });
  const token = grantSeat(match.id, 's1', { host: true, playerIds: ['p1', 'p2'] });
  checkpointLocalMatch(match, { predecessor: 'old-lobby' });
  restoreLocalMatches();
  const ws = { OPEN: 1, readyState: 1, send: () => undefined } as unknown as WebSocket;
  registerClient(ws, { sessionId: 's1', matchId: match.id, lobbyId: null, isSpectator: false, deviceId: null });
  try {
    profileDatabase().exec(`CREATE TRIGGER pause_writes BEFORE UPDATE ON local_matches
      BEGIN SELECT RAISE(ABORT, 'disk unavailable'); END`);
    expect(() => handleClientLeave(ws)).toThrow(/disk unavailable/);
    expect(getMatch(match.id)).toMatchObject({ status: 'in_progress', departed: [] });
    expect(heldSeat(match.id, 's1')?.token).toBe(token);
    profileDatabase().exec('DROP TRIGGER pause_writes');
    handleClientLeave(ws);
    expect(getMatch(match.id)).toMatchObject({ status: 'finished', winnerId: null });
    expect(heldSeat(match.id, 's1')).toBeNull();
    restoreLocalMatches();
    expect(heldSeat(match.id, 's1')).toBeNull();
  } finally {
    removeClient(ws);
    deleteMatch(match.id);
  }
});
