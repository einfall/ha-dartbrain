import type { EffectRule } from '../../shared/dartEffects';
import type { ServerMessage } from '../../shared/protocol';
import { CallerTracker, callerSuppressed, type CallerAnnouncement, type CallerSettings } from './callerModel';
export interface CallerScope { matchId: string | null; ownPlayerIds: readonly string[]; connectionGeneration: number }
export function sameCallerScope(a: CallerScope, b: CallerScope): boolean {
  return a.matchId === b.matchId && a.connectionGeneration === b.connectionGeneration
    && a.ownPlayerIds.length === b.ownPlayerIds.length && a.ownPlayerIds.every(id => b.ownPlayerIds.includes(id));
}
/** Capture ownership/connection at arrival, then recheck after asynchronous effect configuration. */
export async function dispatchCallerMessage(message: ServerMessage, arrival: CallerScope, current: () => CallerScope,
  ready: () => Promise<readonly EffectRule[]>, tracker: CallerTracker, settings: () => CallerSettings,
  play: (announcement: CallerAnnouncement, settings: CallerSettings) => void, signal: AbortSignal): Promise<void> {
  if (!sameCallerScope(arrival, current()) || signal.aborted) return;
  const rules = await ready();
  if (!sameCallerScope(arrival, current()) || signal.aborted) return;
  const preferences = settings();
  for (const announcement of tracker.receiveMany(message, arrival.matchId, arrival.ownPlayerIds, preferences)) {
    if (!callerSuppressed(announcement, rules)) play(announcement, preferences);
  }
}
