import { describe, expect, it, vi } from 'vitest';
import { dispatchCallerMessage, type CallerScope } from '../../src/client/effects/callerDispatch';
import { CallerTracker, defaultCallerSettings } from '../../src/client/effects/callerModel';
import type { EffectRule } from '../../src/shared/dartEffects';
import type { ServerMessage } from '../../src/shared/protocol';
import { parseLabel } from '../../src/shared/scoring';
const message: ServerMessage = { type: 'dart_hit', hit: { event_type: 'dart_hit', match_id: 'm', player_id: 'p', dart_id: 'new', dart_number: 1, source: 'manual', ...parseLabel('S20') } };
describe('caller asynchronous ownership boundary', () => {
  it('discards a buffered hit when reconnect or seat changes while effect rules load', async () => {
    for (const change of [{ connectionGeneration: 2 }, { ownPlayerIds: ['other'] }, { matchId: 'other' }]) {
      const arrival: CallerScope = { matchId: 'm', ownPlayerIds: ['p'], connectionGeneration: 1 };
      let current = arrival;
      let release!: (rules: EffectRule[]) => void;
      const ready = new Promise<EffectRule[]>(resolve => { release = resolve; });
      const tracker = new CallerTracker(), play = vi.fn();
      const receive = vi.spyOn(tracker, 'receiveMany');
      const pending = dispatchCallerMessage(message, arrival, () => current, () => ready, tracker,
        () => ({ ...defaultCallerSettings, enabled: true, activeCallerId: 'test', everyDart: true }), play, new AbortController().signal);
      current = { ...arrival, ...change }; release([]); await pending;
      expect(play).not.toHaveBeenCalled(); expect(receive).not.toHaveBeenCalled();
    }
  });
  it('passes a fresh event once after asynchronous rules resolve', async () => {
    const current: CallerScope = { matchId: 'm', ownPlayerIds: ['p'], connectionGeneration: 2 };
    const tracker = new CallerTracker(), play = vi.fn();
    const send = () => dispatchCallerMessage(message, current, () => current, async () => [], tracker,
      () => ({ ...defaultCallerSettings, enabled: true, activeCallerId: 'test', everyDart: true }), play, new AbortController().signal);
    await send(); await send(); expect(play).toHaveBeenCalledOnce();
  });
});
