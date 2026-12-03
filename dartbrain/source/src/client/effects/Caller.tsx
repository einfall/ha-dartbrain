import { useEffect, useRef, useState } from 'react';
import type { ServerMessage } from '../../shared/protocol';
import type { EffectRule } from '../../shared/dartEffects';
import { AppNotification } from '../components/AppNotifications';
import { useCallerLibrary, readCallerLibrary } from '../hooks/useCallerLibrary';
import { CallerTracker } from './callerModel';
import { dispatchCallerMessage } from './callerDispatch';
import { CallerQueue, installAutomaticCallerAudio } from './callerPlayback';
import { callerSettings, subscribeCallerSettings, useCallerSettings } from './callerPreferences';

const messages = new EventTarget();
const received = 'message';
export function handleCallerMessage(message: ServerMessage): void {
  messages.dispatchEvent(new CustomEvent<ServerMessage>(received, { detail: message }));
}
export function Caller({ matchId, ownPlayerIds, connectionGeneration, getEffectRules }: {
  matchId: string | null; ownPlayerIds: readonly string[]; connectionGeneration: number;
  getEffectRules: () => Promise<readonly EffectRule[]>;
}) {
  const settings = useCallerSettings();
  const ownerKey = [...ownPlayerIds].sort().join('|');
  useCallerLibrary(settings.enabled);
  const scope = useRef({ matchId, ownPlayerIds, connectionGeneration, getEffectRules });
  scope.current = { matchId, ownPlayerIds, connectionGeneration, getEffectRules };
  const tracker = useRef(new CallerTracker());
  const dispatch = useRef<((message: ServerMessage) => void) | null>(null);
  const pendingStart = useRef<{ message: Extract<ServerMessage, { type: 'match_started' }>; generation: number } | null>(null);
  const [notice, setNotice] = useState('');
  const queue = useRef<CallerQueue | null>(null);
  if (!queue.current) queue.current = new CallerQueue(result => {
    setNotice(result.result === 'played' ? '' : result.result === 'blocked'
      ? 'Für die Sprachausgabe einmal den Bildschirm berühren und die Hörprobe erneut starten.'
      : 'Diese Ansage ist im gewählten lokalen Stimmenpaket nicht verfügbar. Paket oder Dateizuordnung prüfen.');
  });
  useEffect(() => {
    const uninstall = installAutomaticCallerAudio(() => callerSettings().enabled);
    const settingsChanged = () => { queue.current?.stop(); setNotice(''); };
    const unsubscribe = subscribeCallerSettings(settingsChanged);
    const page = new AbortController();
    let pending = Promise.resolve();
    const enqueue = (message: ServerMessage) => {
      const arrival = { ...scope.current, ownPlayerIds: [...scope.current.ownPlayerIds] };
      if (message.type === 'match_started') {
        arrival.matchId = message.match.id;
        if (message.yourPlayerIds) arrival.ownPlayerIds = [...message.yourPlayerIds];
      }
      pending = pending.then(() => dispatchCallerMessage(message, arrival, () => scope.current, arrival.getEffectRules,
        tracker.current, callerSettings, (announcement, preferences) => {
          queue.current?.enqueue(announcement, preferences, readCallerLibrary());
        }, page.signal)).catch(() => { /* An unavailable settings read must never interrupt the game. */ });
    };
    dispatch.current = enqueue;
    const onMessage = (event: Event) => {
      const message = (event as CustomEvent<ServerMessage>).detail;
      if (message.type === 'match_started' && scope.current.matchId !== message.match.id) {
        pendingStart.current = { message, generation: scope.current.connectionGeneration };
      } else enqueue(message);
    };
    messages.addEventListener(received, onMessage);
    return () => { dispatch.current = null; page.abort(); messages.removeEventListener(received, onMessage); uninstall(); unsubscribe(); queue.current?.stop(); };
  }, []);
  useEffect(() => {
    tracker.current.resetConnection(); queue.current?.stop(); setNotice('');
    const start = pendingStart.current;
    pendingStart.current = null;
    if (start?.generation === connectionGeneration && start.message.match.id === matchId) dispatch.current?.(start.message);
  }, [matchId, connectionGeneration, ownerKey]);
  return <AppNotification message={notice} title="Caller" color="orange" role="status" />;
}
