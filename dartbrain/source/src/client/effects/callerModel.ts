import type { DartHitEvent } from '../../shared/dartEvents';
import { finalizedVisitEvent } from '../../shared/dartEvents';
import type { EffectRule } from '../../shared/dartEffects';
import { exactEffectFields } from '../../shared/dartEffects';
import type { GameEvent } from '../../shared/gameEvents';
import type { ServerMessage } from '../../shared/protocol';
import { textOf, type MatchState } from '../../shared/types';
import { parseLabel } from '../../shared/scoring';
import type { CallerSettings } from '../../shared/callerSettings';
export { defaultCallerSettings, parseCallerSettings, validateCallerSettings, type CallerSettings } from '../../shared/callerSettings';

export interface CallerAnnouncement {
  key: string;
  text: string;
  /** Alternatives for a single clip. */
  files: string[];
  /** Consecutive clips; all parts must be available in the SAME selected local package. */
  parts?: string[][];
  voiceKey?: string;
  effect?: { kind: 'hit'; label: string; points: number } | { kind: 'game'; triggers: string[] };
}

/** A visual-only effect never mutes the caller. A configured custom sound always wins. */
export function callerSuppressed(announcement: CallerAnnouncement, rules: readonly EffectRule[]): boolean {
  const event = announcement.effect;
  if (!event) return false;
  return rules.some(rule => rule.enabled !== false && Boolean(rule.sound) && (event.kind === 'game'
    ? rule.match.kind === 'game' && event.triggers.includes(rule.match.value)
    : exactEffectFields(rule.match).includes(event.label)
      || rule.match.kind === 'points' && rule.match.value === event.points
      || rule.match.kind === 'ring' && (rule.match.value === 'D' ? 2 : 3) === parseLabel(event.label).mult));
}

export function dartAnnouncement(hit: DartHitEvent): CallerAnnouncement {
  const label = hit.label.toUpperCase();
  const number = Number(label.slice(1));
  const text = label === 'MISS' ? 'Daneben' : label === 'DB' ? 'Bullseye' : label === 'SB' ? '25'
    : label.startsWith('T') ? 'Triple ' + number : label.startsWith('D') ? 'Double ' + number : String(hit.points);
  const field = label === 'MISS' ? 'outside' : label === 'DB' ? 'bull' : label === 'SB' ? 's25' : label.toLowerCase();
  const parts = label.startsWith('T') ? [['triple'], [String(number)]]
    : label.startsWith('D') && label !== 'DB' ? [['double'], [String(number)]] : undefined;
  // Prefer a complete field clip, then a composed double/triple, then the numeric value.
  return { key: `${hit.match_id}/dart/${hit.dart_id}`, text, files: [field, String(hit.points)],
    ...(parts && { parts }), effect: { kind: 'hit', label: hit.label, points: hit.points } };
}
function limitedAdd(values: Set<string>, key: string) {
  values.add(key);
  if (values.size > 512) values.delete(values.values().next().value!);
}

/** Live deltas only: reconnect snapshots and historical corrections never replay old audio. */
export class CallerTracker {
  private previous: MatchState | undefined;
  private lastVisit = '';
  private seen = new Set<string>();
  private wonLegs = new Set<string>();
  resetConnection() { this.previous = undefined; this.lastVisit = ''; }

  receive(message: ServerMessage, matchId: string | null, ownPlayers: readonly string[], settings: CallerSettings): CallerAnnouncement | undefined {
    return this.receiveMany(message, matchId, ownPlayers, settings)[0];
  }
  receiveMany(message: ServerMessage, matchId: string | null, ownPlayers: readonly string[], settings: CallerSettings): CallerAnnouncement[] {
    if (message.type === 'match_state' || message.type === 'match_started' || message.type === 'match_finished') {
      const before = this.previous;
      const after = message.match;
      this.previous = after;
      if (after.currentVisit?.id) this.lastVisit = after.currentVisit.id;
      if (!settings.enabled || after.id !== matchId) return [];
      const results: CallerAnnouncement[] = [];
      if (message.type === 'match_started' && settings.events && after.players.some(player => ownPlayers.includes(player.id))) {
        this.add(results, { key: after.id + '/start', text: 'Game on!', files: ['gameon'], effect: { kind: 'game', triggers: ['new_match'] } });
      }
      if (before?.id !== after.id) return results;
      const visit = finalizedVisitEvent(before, after);
      if (settings.totals && visit && ownPlayers.includes(visit.player_id) && !visit.voided && !visit.leg_finished && visit.total_points !== null) {
        this.add(results, { key: `${after.id}/visit/${visit.visit_id}`, text: `${visit.total_points} Punkte`, files: [String(visit.total_points)], voiceKey: visit.visit_id });
      }
      const player = after.players[after.currentPlayerIndex];
      const changedTurn = after.currentPlayerIndex !== before.currentPlayerIndex || after.legs.length !== before.legs.length
        || before.currentVisit && !after.currentVisit || (before.visits.length !== after.visits.length);
      // The mode supplies the available route, so the caller does not invent checkout rules.
      if (settings.checkouts && changedTurn && after.settings.mode === 'x01' && after.status === 'in_progress'
        && player && ownPlayers.includes(player.id) && message.view?.currentPlayerHint?.startsWith('Checkout')) {
        const raw = textOf(message.view.playerScores[player.id]);
        const remaining = /^\d+$/.test(raw) ? Number(raw) : 0;
        if (remaining > 0 && remaining <= 180) this.add(results, {
          key: `${after.id}/require/${after.legs.length}/${player.id}/${after.visits.length}`,
          text: `Du brauchst ${remaining}`, files: [], parts: [['you_require'], [String(remaining)]],
          voiceKey: after.currentVisit?.id ?? `${after.legs.length}/${after.visits.length}`,
        });
      }
      return results;
    }
    if (!settings.enabled || !matchId) return [];
    if (message.type === 'dart_hit') {
      const hit = message.hit;
      if (hit.match_id !== matchId || !ownPlayers.includes(hit.player_id)) return [];
      this.lastVisit = this.previous?.currentVisit?.id ?? hit.dart_id;
      if (hit.checkout) {
        const key = `${hit.match_id}/leg/${(this.previous?.legs.length ?? 0) + 1}`;
        limitedAdd(this.wonLegs, key);
        return settings.events ? this.only({ key: key + '/checkout', text: 'Game shot!', files: ['gameshot'],
          voiceKey: this.lastVisit, effect: { kind: 'game', triggers: ['checkout', 'leg_won'] } }) : [];
      }
      if (hit.bust || !settings.everyDart) return [];
      return this.only({ ...dartAnnouncement(hit), voiceKey: this.lastVisit });
    }
    if (message.type !== 'game_event') return [];
    const event = message.event;
    if (event.match_id !== matchId || !ownPlayers.includes(event.player_id)) return [];
    const announcement = this.game(event, settings);
    return announcement ? this.only(announcement) : [];
  }
  private add(target: CallerAnnouncement[], announcement: CallerAnnouncement) { target.push(...this.only(announcement)); }
  private only(announcement: CallerAnnouncement): CallerAnnouncement[] {
    if (this.seen.has(announcement.key)) return [];
    limitedAdd(this.seen, announcement.key);
    return [announcement];
  }
  private game(event: GameEvent, settings: CallerSettings): CallerAnnouncement | undefined {
    const leg = `${event.match_id}/leg/${event.leg ?? this.previous?.legs.length ?? 0}`;
    const key = `${event.match_id}/${event.event_type}/${this.lastVisit}/${event.player_id}`;
    const effect = { kind: 'game' as const, triggers: [event.event_type] };
    if (event.event_type === 'player_changed' && settings.players) return { key,
      text: event.player_name ? `${event.player_name} ist an der Reihe.` : 'Nächster Spieler', files: ['next_player'], voiceKey: this.lastVisit, effect };
    if (!settings.events) return;
    if (event.event_type === 'leg_won') {
      if (this.wonLegs.has(leg)) return;
      limitedAdd(this.wonLegs, leg);
      return { key: leg + '/won', text: 'Game shot!', files: ['gameshot'], voiceKey: this.lastVisit, effect: { kind: 'game', triggers: event.reason === 'checkout' ? ['checkout', 'leg_won'] : ['leg_won'] } };
    }
    if (event.event_type === 'set_won') return { key: `${event.match_id}/set/${event.set ?? leg}`, text: 'Satz gewonnen!', files: ['setshot'], effect };
    if (event.event_type === 'match_won') return { key: `${event.match_id}/match-won`, text: 'Match gewonnen!', files: ['matchshot'], effect };
    if (event.event_type === 'bust') return { key, text: 'Überworfen', files: ['busted'], voiceKey: this.lastVisit, effect };
    if (event.event_type === 'new_match') return { key: event.match_id + '/start', text: 'Game on!', files: ['gameon'], effect };
    return;
  }
}
