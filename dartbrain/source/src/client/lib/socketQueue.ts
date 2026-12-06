export const MAX_QUEUED_MESSAGES = 64;
export const MAX_QUEUED_BYTES = 128 * 1024;
export const QUEUE_COMMAND_TTL_MS = 15_000;
export const QUEUE_STATE_TTL_MS = 5_000;

interface Entry { encoded: string; bytes: number; expiresAt: number; context: string; stateKey?: string }

// These describe one frame, turn, peer negotiation, or request/response lease. A new connection
// has a new context: replaying them could count a dart twice or mutate somebody else's turn.
const liveOnly = new Set([
  'add_dart', 'correct_dart', 'set_dart_slot', 'delete_dart_slot', 'delete_dart', 'undo_dart',
  'submit_visit', 'confirm_board_empty', 'scorer_tips', 'scorer_diagnostic', 'media_signal',
  'read_board_clear',
  'camera_control', 'camera_control_result', 'reconnect',
]);
const states = new Set(['scorer_name', 'scorer_camera', 'media_ready', 'media_join', 'update_settings', 'set_player_name', 'set_device_camera']);

/** Bounded reconnect buffer. Ordered commands form barriers for state coalescing. */
export class SocketQueue {
  private entries: Entry[] = [];
  get length() { return this.entries.length; }
  clear() { this.entries = []; }

  enqueue(message: object, context: string, now = Date.now()): boolean {
    this.prune(context, now);
    const type = 'type' in message ? message.type : undefined;
    if (typeof type !== 'string' || liveOnly.has(type)) return false;
    let encoded: string;
    try { encoded = JSON.stringify(message); } catch { return false; }
    const bytes = new TextEncoder().encode(encoded).byteLength;
    if (bytes > 16 * 1024) return false;
    const key = states.has(type) ? type + ':' + ('playerId' in message ? message.playerId : 'deviceId' in message ? message.deviceId : '') : undefined;
    const entries = [...this.entries];
    if (key) {
      // Do not move an update made before Start Match to after that command, for example.
      for (let i = entries.length - 1; i >= 0 && entries[i].stateKey; i--) {
        if (entries[i].stateKey === key) { entries.splice(i, 1); break; }
      }
    }
    if (entries.length >= MAX_QUEUED_MESSAGES || entries.reduce((sum, entry) => sum + entry.bytes, 0) + bytes > MAX_QUEUED_BYTES) return false;
    entries.push({ encoded, bytes, context, expiresAt: now + (key ? QUEUE_STATE_TTL_MS : QUEUE_COMMAND_TTL_MS), stateKey: key });
    this.entries = entries;
    return true;
  }

  take(context: string, now = Date.now()): string[] {
    this.prune(context, now);
    const result = this.entries.map(entry => entry.encoded);
    this.clear();
    return result;
  }

  private prune(context: string, now: number) {
    this.entries = this.entries.filter(entry => entry.context === context && entry.expiresAt > now);
  }
}
