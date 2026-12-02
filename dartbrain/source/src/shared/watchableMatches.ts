/** Public discovery data for a read-only viewer. Never includes a seat or device identity. */
export interface WatchableMatch {
  id: string;
  createdAt: number;
  players: string[];
  ownerOnline: boolean;
}
