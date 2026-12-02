import type { DatabaseSync } from 'node:sqlite';
import type { MatchState } from '../shared/types';
import { profileDatabase, recordProfileMatch } from './profiles';
import { restoreSeats, snapshotSeats, type SeatSnapshot } from './seats';

// Private server state. Global settings/profile exports deliberately omit this table and its seats.
let db: DatabaseSync | undefined;
const predecessors = new Map<string, string>();

export function recoverLocalMatches(matches: Map<string, MatchState>): void {
  db = profileDatabase();
  db.exec(`CREATE TABLE IF NOT EXISTS local_matches (
    id TEXT PRIMARY KEY, predecessor TEXT NOT NULL, state TEXT NOT NULL, seats TEXT NOT NULL
  )`);
  for (const row of db.prepare('SELECT * FROM local_matches').all()) {
    const match = JSON.parse(String(row.state)) as MatchState;
    // A crash can occur between saving the winning dart and archiving the result. The results
    // table is idempotent by (profileId, matchId), so replaying a finish cannot count it twice.
    if (match.status === 'finished') recordProfileMatch(match);
    if (match.expiresAt <= Date.now()) {
      forgetLocalMatch(match.id);
      continue;
    }
    matches.set(match.id, match);
    predecessors.set(match.id, String(row.predecessor));
    restoreSeats(match.id, JSON.parse(String(row.seats)) as SeatSnapshot);
  }
}

export function checkpointLocalMatch(
  match: MatchState,
  { predecessor = predecessors.get(match.id), departingSession, revokeAllSeats = false }: { predecessor?: string; departingSession?: string; revokeAllSeats?: boolean } = {},
): void {
  if (!match.localMatch || !predecessor) return;
  db?.prepare(`INSERT INTO local_matches(id, predecessor, state, seats) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET state = excluded.state, seats = excluded.seats`)
    .run(match.id, predecessor, JSON.stringify(match), JSON.stringify(revokeAllSeats ? [] : snapshotSeats(match.id).filter(([, seat]) => seat.sessionId !== departingSession)));
  predecessors.set(match.id, predecessor);
}

export function localSuccessor(roomId: string): string | undefined {
  for (const [id, predecessor] of predecessors) if (predecessor === roomId) return id;
}

export function forgetLocalMatch(id: string, keepOnDisk = false): void {
  if (!keepOnDisk) db?.prepare('DELETE FROM local_matches WHERE id = ?').run(id);
  predecessors.delete(id);
}
