import type { MatchSettings, Player } from './types';

export interface RecentLocalMatch {
  id: string;
  finishedAt: number;
  settings: MatchSettings;
  players: (Pick<Player, 'id' | 'name' | 'profileId' | 'avatarId'> & { score: number })[];
  canRematch: boolean;
}
