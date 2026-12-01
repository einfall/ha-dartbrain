export interface Client {
  sessionId: string;
  /** Persistent browser board identity, private to the server. */
  boardKey?: string | null;
  lobbyId: string | null;
  matchId: string | null;
  isSpectator: boolean;
  /**
   * Set once this connection has identified itself as a scoring device. A connection is either a
   * frontend or a scoring device, never both, and this is what tells them apart.
   */
  deviceId: string | null;
}
