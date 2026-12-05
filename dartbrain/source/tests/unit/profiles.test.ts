import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { avatars } from '../../src/shared/avatarCatalog';
import { mostRecentProfileGame, profileForm, summarizeOpponents, summarizeProfile, type ProfileMatchResult } from '../../src/shared/profiles';
import { closeProfileDatabase, deleteProfile, listProfiles, profileDatabase, profileHistory, recordProfileMatch, saveProfile } from '../../src/server/profiles';
import { makeMatch, playVisit } from '../helpers';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dartbrain-profiles-'));
  vi.stubEnv('DARTBRAIN_DATA_DIR', dir);
});
afterEach(() => {
  closeProfileDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe('household player profiles', () => {
  it('validates names and catalogue IDs and keeps its identity after edits and a database reopen', () => {
    const profile = saveProfile({ name: ' Ben ', avatarId: avatars[0].id });
    expect(profile.name).toBe('Ben');
    expect(() => saveProfile({ name: 'ben' })).toThrow(/bereits/);
    expect(() => saveProfile({ name: ' ' })).toThrow();
    expect(() => saveProfile({ name: 'A', avatarId: 'https://example.com/avatar' })).toThrow(/Profilbild/);
    const other = saveProfile({ name: 'Anna' });
    expect(other.avatarId).toBeNull();
    expect(() => saveProfile({ name: 'ben' }, other.id)).toThrow(/bereits/);
    const renamed = saveProfile({ name: 'Benni', avatarId: avatars[1].id }, profile.id);
    closeProfileDatabase();
    expect(listProfiles()).toEqual([other, renamed]);
    expect(profileHistory(profile.id)).toEqual({ profile: renamed, matches: [] });
    expect(() => profileHistory('unknown')).toThrow(/gefunden/);
  });

  it('derives last gameplay from archived completion dates across imports, edits and a database reopen', () => {
    const ben = saveProfile({ name: 'Ben' });
    const neverPlayed = saveProfile({ name: 'Neu' });
    expect(ben.lastPlayedAt).toBeNull();
    const players = [{ id: 'p1', profileId: ben.id, name: ben.name }];
    const finish = (id: string, finishedAt: number) => ({
      ...playVisit(makeMatch({ id, players, settings: { startScore: 50 } }), 'p1', ['DB']), finishedAt,
    });
    recordProfileMatch(finish('newer', 2_000));
    recordProfileMatch(finish('older-import', 1_000));
    recordProfileMatch(makeMatch({ id: 'unfinished', players, settings: { startScore: 50 } }));
    expect(saveProfile({ name: 'Ben umbenannt' }, ben.id).lastPlayedAt).toBe(2_000);
    closeProfileDatabase();
    expect(listProfiles().find(profile => profile.id === ben.id)?.lastPlayedAt).toBe(2_000);
    expect(profileHistory(ben.id).profile.lastPlayedAt).toBe(2_000);
    expect(listProfiles().find(profile => profile.id === neverPlayed.id)?.lastPlayedAt).toBeNull();
    expect(mostRecentProfileGame(profileHistory(ben.id).matches.slice().reverse())).toBe(2_000);
  });

  it('records a whole finished result once, retains it after restart and aggregates counted darts rather than averages', () => {
    const ben = saveProfile({ name: 'Ben' });
    const other = saveProfile({ name: 'Gegner' });
    const players = [{ id: 'p1', profileId: ben.id, name: 'Ben' }, { id: 'p2', profileId: other.id, name: 'Gegner' }];
    let first = makeMatch({ id: 'first', players, settings: { startScore: 101 } });
    first = playVisit(first, 'p1', ['T20', 'T20']); // Bust: 0 points, 3 darts.
    first = playVisit(first, 'p2', ['S20']);        // Early submit still costs 3 darts.
    first = playVisit(first, 'p1', ['T17', 'DB']);  // Checkout: 101 points, 2 darts.
    const confirmedTip = first.legs[0].visits.at(-1)!.darts[0];
    confirmedTip.tipConfirmed = true;
    recordProfileMatch(first);
    profileDatabase().prepare("UPDATE results SET result = json_remove(result, '$.legStats') WHERE matchId = ?").run(first.id);
    recordProfileMatch(first);
    const second = playVisit(makeMatch({ id: 'second', players, settings: { startScore: 50 } }), 'p1', ['DB']);
    recordProfileMatch(second);
    closeProfileDatabase();
    const results = profileHistory(ben.id).matches;
    expect(results).toHaveLength(2);
    expect(results.find(row => row.matchId === 'first')).toMatchObject({
      won: true, legs: 1, legsWon: 1, points: 101, darts: 5, bestVisit: 101, bestCheckout: 101, count180: 0,
      legStats: [{ points: 101, darts: 5, firstNinePoints: 101, firstNineDarts: 5, checkout: 101,
        visits: [0, 1, 0, 0], hits: { T17: 1, DB: 1 },
        detail: { positions: [[confirmedTip.x, confirmedTip.y]], lowVisits: [1, 0], busts: 1, checkoutVisits: 2 } }],
    });
    expect(summarizeProfile(results)).toEqual({
      matches: 2, wins: 2, legs: 2, legsWon: 2, points: 151, darts: 6, bestVisit: 101, bestCheckout: 101, count180: 0,
    });
    expect(summarizeProfile(profileHistory(other.id).matches)).toMatchObject({ matches: 2, wins: 0, points: 20, darts: 3 });
  });

  it('joins existing match ids to current opponents and counts group meetings without treating every other player as the winner', () => {
    const ben = saveProfile({ name: 'Ben' });
    const anna = saveProfile({ name: 'Anna' });
    const p1 = { id: 'p1', name: ben.name, profileId: ben.id };
    const p2 = { id: 'p2', name: anna.name, profileId: anna.id };
    // A guest may happen to share a name with a saved profile.
    const guest = { id: 'p3', name: anna.name };
    for (const [id, players] of [
      ['ben-wins', [p1, p2, guest]], ['anna-wins', [p2, p1, guest]], ['guest-wins', [guest, p1, p2]],
      ['solo-with-guest', [guest, p1]],
    ] as const) {
      const match = makeMatch({ id, players: [...players], settings: { startScore: 50 } });
      recordProfileMatch(playVisit(match, players[0].id, ['DB']));
    }
    saveProfile({ name: 'Annika', avatarId: avatars[1].id }, anna.id);
    closeProfileDatabase();
    const matches = profileHistory(ben.id).matches;
    expect(matches).toHaveLength(4);
    expect(summarizeOpponents(matches)).toEqual([{
      id: anna.id, name: 'Annika', avatarId: avatars[1].id,
      meetings: 3, wins: 1, losses: 1, neitherWon: 1, ownLegs: 1, opponentLegs: 1,
    }]);
    expect(matches.find(m => m.matchId === 'solo-with-guest')?.opponents).toEqual([]);
    expect(summarizeOpponents(matches.filter(m => m.matchId === 'anna-wins'))[0]).toMatchObject({ meetings: 1, losses: 1 });
    expect(summarizeOpponents([{ ...matches[0], opponents: undefined }])).toEqual([]);
  });

  it('archives actual X01 throws without counting unused slots as misses', () => {
    const profile = saveProfile({ name: 'Spieler' });
    const players = [{ id: 'p1', profileId: profile.id, name: profile.name }];
    let match = makeMatch({ players, settings: { startScore: 72, doubleIn: true, legsToWinSet: 2 } });
    match = playVisit(match, 'p1', []);
    match = playVisit(match, 'p1', ['miss', 'S20', 'D20']);
    match = playVisit(match, 'p1', ['D16']);
    match = playVisit(match, 'p1', ['miss', 'D20']);
    recordProfileMatch(match);

    expect(profileHistory(profile.id).matches[0]).toMatchObject({
      points: 112, darts: 10,
      legStats: [{ points: 72, darts: 7, hits: { miss: 1, S20: 1, D20: 1, D16: 1 } }],
      openLegStats: { points: 40, darts: 3, hits: { miss: 1, D20: 1 } },
    });
  });

  it('retains each seat’s actual legs in each set, including guests and players renamed after the final', () => {
    const ben = saveProfile({ name: 'Ben' });
    const mia = saveProfile({ name: 'Mia' });
    const players = [{ id: 'p1', name: ben.name, profileId: ben.id }, { id: 'p2', name: mia.name, profileId: mia.id },
      { id: 'p3', name: 'Gast' }];
    let match = makeMatch({ players, settings: { startScore: 50, setsToWinMatch: 3, legsToWinSet: 2 } });
    for (const winner of [[0, 2, 0], [1, 1], [0, 0], [2, 2], [1, 0, 0]].flat()) {
      while (match.currentPlayerIndex !== winner) match = playVisit(match, players[match.currentPlayerIndex].id, []);
      match = playVisit(match, players[winner].id, ['DB']);
    }
    expect(match.status).toBe('finished');
    recordProfileMatch(match);
    saveProfile({ name: 'Mimi' }, mia.id);
    closeProfileDatabase();
    const { matches } = profileHistory(ben.id);
    expect(matches[0].setResult).toEqual({ setsToWinMatch: 3, legsToWinSet: 2,
      players: [{ profileId: ben.id, legsBySet: [2, 0, 2, 0, 2] }, { profileId: mia.id, legsBySet: [0, 2, 0, 0, 1] },
        { guestName: 'Gast', legsBySet: [1, 0, 0, 2, 0] }] });
    expect(profileHistory(mia.id).matches[0].setResult).toEqual(matches[0].setResult);
    expect(summarizeOpponents(matches, ben.id)).toMatchObject([{ name: 'Mimi', sets: { meetings: 1, own: 3, opponent: 1 } }]);
    deleteProfile(mia.id);
    expect(summarizeOpponents(profileHistory(ben.id).matches, ben.id)).toEqual([]);
  });

  it('forgets a deleted opponent immediately and still records the other player when a match in progress ends', () => {
    const ben = saveProfile({ name: 'Ben' });
    const anna = saveProfile({ name: 'Anna' });
    const players = [{ id: 'p1', profileId: ben.id, name: ben.name }, { id: 'p2', profileId: anna.id, name: anna.name }];
    const first = makeMatch({ id: 'first', players, settings: { startScore: 50 } });
    const next = makeMatch({ id: 'next', players, settings: { startScore: 50 } });
    recordProfileMatch(playVisit(first, 'p1', ['DB']));
    deleteProfile(anna.id);
    expect(() => profileHistory(anna.id)).toThrow(/nicht gefunden/i);
    expect(() => deleteProfile(anna.id)).toThrow(/nicht gefunden/i);
    const namesake = saveProfile({ name: 'Anna' });
    recordProfileMatch(playVisit(next, 'p1', ['DB']));
    closeProfileDatabase();
    const matches = profileHistory(ben.id).matches;
    expect(matches).toHaveLength(2);
    expect(summarizeOpponents(matches)).toEqual([]);
    expect(profileHistory(namesake.id).matches).toEqual([]);
  });
});

describe('player form across completed x01 games', () => {
  function game(id: number, points: number, darts: number): ProfileMatchResult {
    return {
      matchId: String(id), finishedAt: id, mode: 'x01', startScore: 301, won: true,
      legs: 1, legsWon: 1, points, darts, bestVisit: 0, bestCheckout: 0, count180: 0,
    };
  }

  it('compares the newest ten to the preceding ten by darts and draws only the twenty in time order', () => {
    const recent = Array.from({ length: 10 }, (_, i) => game(20 - i, i % 2 ? 60 : 120, i % 2 ? 3 : 12));
    const earlier = Array.from({ length: 10 }, (_, i) => game(10 - i, 15, 3));
    const otherMode = { ...game(23, 180, 3), mode: 'countup', startScore: null };
    const history = [otherMode, game(22, 0, 0), ...recent, ...earlier, game(0, 180, 3)];
    const form = profileForm(history);
    expect(form.recent).toEqual({ count: 10, darts: 75, average: 36 });
    expect(form.previous).toEqual({ count: 10, darts: 30, average: 15 });
    expect(form.difference).toBe(21);
    expect(form.chronological.map(match => match.finishedAt)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('shows partial periods with their sample sizes, without inventing a comparative trend', () => {
    expect(profileForm([game(1, 0, 0)]).recent).toEqual({ count: 0, darts: 0, average: null });
    const games = Array.from({ length: 19 }, (_, i) => game(19 - i, 0, 3));
    const form = profileForm(games);
    expect(form.recent.average).toBe(0);
    expect(form.previous).toEqual({ count: 9, darts: 27, average: 0 });
    expect(form.difference).toBeNull();
  });
});


describe('last gameplay in legacy and imported histories', () => {
  it('uses the greatest valid completion timestamp regardless of history order', () => {
    expect(mostRecentProfileGame([{ finishedAt: 100 }, { finishedAt: 300 }, { finishedAt: 200 }])).toBe(300);
    expect(mostRecentProfileGame([{ finishedAt: 0 }])).toBe(0);
    expect(mostRecentProfileGame([{ finishedAt: NaN }, { finishedAt: Infinity }, { finishedAt: -1 }, { finishedAt: 9e15 }])).toBeNull();
    expect(mostRecentProfileGame([])).toBeNull();
  });
});
