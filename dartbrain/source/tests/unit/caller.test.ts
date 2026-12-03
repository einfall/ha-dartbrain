import { describe, expect, it } from 'vitest';
import { CallerTracker, dartAnnouncement, callerSuppressed, defaultCallerSettings, parseCallerSettings, validateCallerSettings } from '../../src/client/effects/callerModel';
import type { DartHitEvent } from '../../src/shared/dartEvents';
import type { MatchState, CurrentVisit } from '../../src/shared/types';
import type { ServerMessage } from '../../src/shared/protocol';
import type { EffectRule } from '../../src/shared/dartEffects';
import { parseLabel } from '../../src/shared/scoring';
import { hitEffectWithSound, gameEffectWithSound } from '../../src/client/effects/playback';
const settings = { ...defaultCallerSettings, enabled: true, activeCallerId: 'test' };
function hit(id = 'd1', label = 'S20'): DartHitEvent {
  return { event_type: 'dart_hit', match_id: 'm', player_id: 'p', dart_id: id, dart_number: 1, source: 'camera', ...parseLabel(label) };
}
function match(visit?: CurrentVisit): MatchState {
  return { id: 'm', status: 'in_progress', players: [{ id: 'p', name: 'Ben' }], settings: { mode: 'x01' },
    currentPlayerIndex: 0, currentVisit: visit, visits: [], legs: [], createdAt: 1, finishedAt: null, winnerId: null,
    departed: [], rematchVotes: {} } as unknown as MatchState;
}
function snapshot(value: MatchState): ServerMessage { return { type: 'match_state', match: value } as ServerMessage; }
function current(): CurrentVisit {
  return { id: 'v', playerId: 'p', locked: true,
    darts: ['d1', 'd2', 'd3'].map(id => ({ id, x: 500000, y: 800000, score: parseLabel('S20') })) };
}
const receive = (tracker: CallerTracker, message: ServerMessage, options = settings) => tracker.receive(message, 'm', ['p'], options);

describe('local caller live identity and scores', () => {
  it('calls a live match start once, while an ordinary restored snapshot stays silent', () => {
    const tracker = new CallerTracker();
    const start = { type: 'match_started', match: match() } as ServerMessage;
    expect(receive(tracker, start)).toMatchObject({ files: ['gameon'] });
    expect(receive(tracker, { type: 'game_event', event: { event_type: 'new_match', match_id: 'm', player_id: 'p' } })).toBeUndefined();
    tracker.resetConnection(); expect(receive(tracker, snapshot(match()))).toBeUndefined();
  });

  it('silently seeds reconnect snapshots and calls each finalized corrected total once', () => {
    const tracker = new CallerTracker(), visit = current();
    const after = { ...match(), visits: [{ darts: visit.darts, playerId: 'p', visitNumber: 1, voided: false }] };
    expect(receive(tracker, snapshot(after))).toBeUndefined();
    tracker.resetConnection(); receive(tracker, snapshot(match(visit)));
    visit.darts[0] = { ...visit.darts[0], score: parseLabel('S1'), corrected: true };
    expect(receive(tracker, snapshot(match(visit)))).toBeUndefined();
    expect(receive(tracker, snapshot(after))).toMatchObject({ text: '41 Punkte', files: ['41'] });
    expect(receive(tracker, snapshot(after))).toBeUndefined();
    tracker.resetConnection(); expect(receive(tracker, snapshot(after))).toBeUndefined();
  });
  it('deduplicates darts, ignores other players and never treats corrections as a new throw', () => {
    const tracker = new CallerTracker(), options = { ...settings, everyDart: true };
    expect(receive(tracker, { type: 'dart_hit', hit: hit() }, options)).toMatchObject({ text: '20' });
    expect(receive(tracker, { type: 'dart_hit', hit: hit() }, options)).toBeUndefined();
    expect(receive(tracker, { type: 'dart_hit', hit: { ...hit('d2'), player_id: 'other' } }, options)).toBeUndefined();
    expect(receive(tracker, { type: 'game_event', event: { event_type: 'visit_corrected', match_id: 'm', player_id: 'p' } }, options)).toBeUndefined();
    expect(receive(tracker, { type: 'dart_hit', hit: hit('d3') }, { ...options, enabled: false })).toBeUndefined();
    expect(receive(new CallerTracker(), { type: 'dart_hit', hit: hit() }, settings)).toBeUndefined();
  });
  it('calls immediate checkout once, then distinct set and match events without a second gameshot', () => {
    const tracker = new CallerTracker();
    expect(receive(tracker, { type: 'dart_hit', hit: { ...hit(), checkout: true } })).toMatchObject({ files: ['gameshot'] });
    const event = { match_id: 'm', player_id: 'p', leg: 1, set: 1 };
    expect(receive(tracker, { type: 'game_event', event: { ...event, event_type: 'leg_won' } })).toBeUndefined();
    expect(receive(tracker, { type: 'game_event', event: { ...event, event_type: 'set_won' } })).toMatchObject({ files: ['setshot'] });
    expect(receive(tracker, { type: 'game_event', event: { ...event, event_type: 'match_won' } })).toMatchObject({ files: ['matchshot'] });
    expect(receive(tracker, { type: 'game_event', event: { ...event, event_type: 'match_won' } })).toBeUndefined();
  });
  it('honors event/total/checkout switches and permits distinct busts in the same leg', () => {
    const tracker = new CallerTracker();
    const event: ServerMessage = { type: 'game_event', event: { event_type: 'bust', match_id: 'm', player_id: 'p', leg: 1 } };
    receive(tracker, snapshot(match(current())));
    expect(receive(tracker, event, { ...settings, events: false })).toBeUndefined();
    expect(receive(tracker, event)).toMatchObject({ files: ['busted'] });
    expect(receive(tracker, event)).toBeUndefined();
    receive(tracker, snapshot(match({ ...current(), id: 'second' })));
    expect(receive(tracker, event)).toMatchObject({ text: 'Überworfen' });
  });
  it('composes you_require plus the mode-supplied remaining score at a new turn, never on reload', () => {
    const tracker = new CallerTracker(), before = match(current());
    const after = { ...match(), visits: [{ darts: before.currentVisit!.darts, playerId: 'p', visitNumber: 1, voided: false }] };
    const message = { type: 'match_state', match: after, view: { playerScores: { p: '120' }, currentPlayerHint: 'Checkout · T20 → S20 → D20' } } as unknown as ServerMessage;
    receive(tracker, snapshot(before));
    const announcements = tracker.receiveMany(message, 'm', ['p'], settings);
    expect(announcements).toHaveLength(2);
    expect(announcements[1]).toMatchObject({ parts: [['you_require'], ['120']] });
    expect(receive(tracker, message)).toBeUndefined();
    tracker.resetConnection(); expect(receive(tracker, message)).toBeUndefined();
    receive(tracker, snapshot(before));
    expect(tracker.receiveMany(message, 'm', ['p'], { ...settings, checkouts: false })).toHaveLength(0);
  });
  it('maps segments and numeric fallback without external resources', () => {
    expect(dartAnnouncement(hit('a', 'T20'))).toMatchObject({ files: ['t20', '60'], parts: [['triple'], ['20']] });
    expect(dartAnnouncement(hit('a', 'DB'))).toMatchObject({ files: ['bull', '50'] });
    expect(dartAnnouncement(hit('a', 'miss'))).toMatchObject({ files: ['outside', '0'] });
  });
});
describe('custom effect sound priority', () => {
  const visual: EffectRule = { id: 'visual', match: { kind: 'field', value: 'T20' }, visual: { kind: 'giphy', id: 'gif' }, sound: null };
  const custom: EffectRule = { id: 'custom', match: { kind: 'ring', value: 'T' }, visual: null, sound: { kind: 'asset', url: '/api/dartbrain/assets/custom.wav' } };
  it('does not mute the caller for visuals but always plays a matching individual sound instead', () => {
    const announcement = dartAnnouncement(hit('a', 'T20'));
    expect(callerSuppressed(announcement, [visual])).toBe(false);
    expect(callerSuppressed(announcement, [visual, custom])).toBe(true);
    expect(hitEffectWithSound([visual, custom], 'T20', 60)).toMatchObject({ visual: visual.visual, sound: custom.sound });
    expect(callerSuppressed(announcement, [{ ...custom, enabled: false }])).toBe(false);
  });
  it('uses the same checkout and leg fallback priorities for caller suppression and actual custom playback', () => {
    const leg: EffectRule = { ...custom, match: { kind: 'game', value: 'leg_won' } };
    const checkout = { key: 'win', text: 'Game shot', files: ['gameshot'], effect: { kind: 'game' as const, triggers: ['checkout', 'leg_won'] } };
    expect(callerSuppressed(checkout, [leg])).toBe(true);
    expect(gameEffectWithSound([leg], ['checkout', 'leg_won'])?.sound).toEqual(leg.sound);
    expect(callerSuppressed({ ...checkout, effect: { kind: 'game', triggers: ['set_won'] } }, [leg])).toBe(false);
  });
});
describe('global local-only settings', () => {
  it('validates new fields and disables old remote/device caller settings', () => {
    expect(parseCallerSettings(null)).toEqual(defaultCallerSettings);
    expect(parseCallerSettings('{"enabled":true,"source":"url","baseUrl":"https://remote.example/"}')).toEqual(defaultCallerSettings);
    expect(parseCallerSettings(JSON.stringify(settings))).toEqual(settings);
    for (const patch of [{ volume: 101 }, { activeCallerId: '../x' }, { random: 1 }]) expect(() => validateCallerSettings({ ...settings, ...patch })).toThrow();
  });
});
