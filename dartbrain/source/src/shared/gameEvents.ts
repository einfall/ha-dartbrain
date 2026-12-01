import type { MatchSettings } from './types';

export const gameEventTypes = ['bust', 'leg_won', 'set_won', 'match_won', 'player_changed', 'visit_corrected', 'new_match'] as const;
export type GameEventType = (typeof gameEventTypes)[number];

export interface GameEvent {
  event_type: GameEventType;
  match_id: string;
  player_id: string;
  player_name?: string;
  reason?: string;
  leg?: number;
  set?: number;
  players?: { id: string; name: string }[];
  settings?: MatchSettings;
}
