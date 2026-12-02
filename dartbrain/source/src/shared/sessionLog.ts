/** Diagnostic records contain only bounded, explicitly selected game data, never wire credentials. */
export type SessionLogSource = 'game' | 'camera' | 'images' | 'system';
export interface SessionLogEvent {
  id: number;
  at: number;
  matchId: string | null;
  type: string;
  source: SessionLogSource;
  details: Record<string, unknown>;
}
export interface SessionLogSession {
  matchId: string;
  startedAt: number;
  lastEventAt: number;
  eventCount: number;
  players: string[];
  mode: string;
  status: string;
}
export interface SessionLogStatus {
  enabled: boolean;
  available: boolean;
  error?: string;
  retentionDays: number;
  maxBytes: number;
  bytes: number;
  eventCount: number;
  sessionCount: number;
  droppedEvents: number;
}
export interface SessionLogSessions { sessions: SessionLogSession[]; truncated: boolean; }
export interface SessionLogEvents { events: SessionLogEvent[]; nextCursor: number; truncated: boolean; }
