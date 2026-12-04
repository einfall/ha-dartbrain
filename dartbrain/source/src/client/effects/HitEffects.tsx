import { Text } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { EffectSettings } from '../../shared/dartEffects';
import type { DartHitEvent } from '../../shared/dartEvents';
import type { PendingCheckout } from '../../shared/types';
import type { GameEvent } from '../../shared/gameEvents';
import { effectDisplay, playPreference } from '../lib/playPreferences';
import type { ServerMessage } from '../../shared/protocol';
import { Caller, handleCallerMessage } from './Caller';
import {
  effectAudioState, effectEvents, effectRefresh, effectSoundEnabled, installAutomaticEffectSound,
  gameEffectWithSound, hitEffectWithSound, playEffect, refreshEffectSettings,
} from './playback';

const hitEvent = 'live-hit';

export function handleEffectMessage(message: ServerMessage, deferCaller = false): void {
  if (!deferCaller) handleCallerMessage(message);
  if (message.type === 'effects_changed') refreshEffectSettings();
  if (message.type === 'dart_hit') {
    effectEvents.dispatchEvent(new CustomEvent<DartHitEvent>(hitEvent, { detail: message.hit }));
  }
  if (message.type === 'game_event') effectEvents.dispatchEvent(new CustomEvent<GameEvent>(hitEvent, { detail: message.event }));
}

interface Props {
  matchId: string | null;
  ownPlayerIds: readonly string[];
  connectionGeneration: number;
  boardHost: HTMLDivElement;
  checkout?: PendingCheckout;
  onCheckoutComplete?: (key: string) => void;
}

export function HitEffects({ matchId, ownPlayerIds, connectionGeneration, boardHost, checkout, onCheckoutComplete }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const owners = useRef(ownPlayerIds);
  owners.current = ownPlayerIds;
  const config = useRef<EffectSettings>({ rules: [], giphyApiKey: '' });
  const pendingSettings = useRef<Promise<void> | null>(null);
  const [rules, setRules] = useState(config.current.rules);
  const [enabledSound, setEnabledSound] = useState(effectSoundEnabled);
  useEffect(installAutomaticEffectSound, []);
  const celebrated = useRef(new Set<string>());
  const rounds = useRef(new Set<string>());
  const seenHits = useRef(new Set<string>());
  const complete = useRef(onCheckoutComplete);
  complete.current = onCheckoutComplete;

  useEffect(() => {
    let request: AbortController | undefined;
    const update = () => {
      request?.abort();
      const current = new AbortController();
      request = current;
      pendingSettings.current = (async () => {
        const response = await fetch('/api/dartbrain/effects', {
          cache: 'no-store', signal: AbortSignal.any([current.signal, AbortSignal.timeout(5000)]),
        });
        if (!response.ok) return;
        const settings: EffectSettings = await response.json();
        if (!current.signal.aborted) {
          config.current = settings;
          setRules(settings.rules);
        }
      })().catch(() => { /* Game and local preview continue during connection loss. */ });
    };
    update();
    effectEvents.addEventListener(effectRefresh, update);
    return () => {
      request?.abort();
      effectEvents.removeEventListener(effectRefresh, update);
    };
  }, [connectionGeneration]);

  useEffect(() => {
    if (!matchId || !ownPlayerIds.length) return;
    // Hint local immutable files for the next hit. GIPHY media is always obtained directly by ID.
    const urls = new Set<string>();
    for (const rule of rules) {
      if (rule.sound) urls.add(rule.sound.url);
      if (rule.visual?.kind === 'asset') urls.add(rule.visual.url);
    }
    const hints = Array.from(urls, url => {
      const hint = document.createElement('link');
      hint.rel = 'prefetch';
      hint.href = url;
      document.head.append(hint);
      return hint;
    });
    return () => hints.forEach(hint => hint.remove());
  }, [matchId, ownPlayerIds.length, rules]);

  useEffect(() => {
    const page = new AbortController();
    let queue = Promise.resolve();
    let playback = new AbortController();
    const seen = seenHits.current;
    if (checkout && matchId && owners.current.includes(checkout.winnerId)) {
      rounds.current.add(`${matchId}/${checkout.leg}`);
      if (rounds.current.size > 128) rounds.current.delete(rounds.current.values().next().value!);
      if (celebrated.current.has(checkout.key)) complete.current?.(checkout.key);
      else {
        celebrated.current.add(checkout.key);
        if (celebrated.current.size > 128) celebrated.current.delete(celebrated.current.values().next().value!);
        queue = queue.then(async () => {
          await pendingSettings.current;
          if (page.signal.aborted || !host.current) return;
          const rule = gameEffectWithSound(config.current.rules, ['checkout', 'leg_won']);
          if (rule) {
            const inBoard = effectDisplay() === 'board';
            await playEffect(inBoard ? boardHost : host.current, playPreference('effects')?rule:{...rule,visual:null}, config.current.giphyApiKey, page.signal, inBoard ? 'board' : 'overlay');
          }
        }).catch(() => {}).finally(() => { if (!page.signal.aborted) complete.current?.(checkout.key); });
      }
    }
    const live = (event: Event) => {
      const hit = (event as CustomEvent<DartHitEvent | GameEvent>).detail;
      if (hit.match_id !== matchId || !owners.current.includes(hit.player_id)) return;
      if (hit.event_type === 'dart_hit' && (hit.checkout || hit.bust)) return;
      if (hit.event_type !== 'dart_hit' && hit.leg && rounds.current.has(`${hit.match_id}/${hit.leg}`)
        && hit.event_type === 'leg_won') return;
      if (hit.event_type === 'dart_hit') {
        if (seen.has(hit.dart_id)) return;
        seen.add(hit.dart_id);
      }
      if (seen.size > 128) seen.delete(seen.values().next().value!);
      // Snapshot the rules at the throw. An edit while previous celebrations are playing should
      // affect future throws, even if this throw has to wait for its own media.
      if (hit.event_type === 'bust' || hit.event_type === 'leg_won' && hit.reason === 'checkout') {
        playback.abort(); playback = new AbortController(); queue = Promise.resolve();
      }
      const signal = AbortSignal.any([page.signal, playback.signal]);
      const atHit = Promise.resolve(pendingSettings.current).then(() => config.current);
      queue = queue.then(async () => {
        const { rules, giphyApiKey } = await atHit;
        if (signal.aborted || !host.current) return;
        const triggers = hit.event_type === 'leg_won' && hit.reason === 'checkout'
          ? ['checkout', 'leg_won'] : [hit.event_type];
        const rule = hit.event_type === 'dart_hit' ? hitEffectWithSound(rules, hit.label, hit.points) : gameEffectWithSound(rules, triggers);
        if (!rule || signal.aborted || !host.current) return;
        const inBoard = effectDisplay() === 'board';
        await playEffect(inBoard ? boardHost : host.current, playPreference('effects')?rule:{...rule,visual:null}, giphyApiKey, signal, inBoard ? 'board' : 'overlay');
      }).catch(() => {});
    };
    const audioState = () => setEnabledSound(effectSoundEnabled());
    // The automatic installer can create an already-running context before this subscription.
    // Read it once as well as observing later state changes, so the activation hint is truthful.
    audioState();
    effectEvents.addEventListener(hitEvent, live);
    effectEvents.addEventListener(effectAudioState, audioState);
    return () => {
      page.abort(); playback.abort();
      effectEvents.removeEventListener(hitEvent, live);
      effectEvents.removeEventListener(effectAudioState, audioState);
    };
  }, [matchId, boardHost, checkout?.key, ownPlayerIds.length]);

  return createPortal(<>
    <Caller matchId={matchId} ownPlayerIds={ownPlayerIds} connectionGeneration={connectionGeneration}
      getEffectRules={async () => { await pendingSettings.current; return config.current.rules; }} />
    <div ref={host} />
    {!enabledSound && matchId && ownPlayerIds.length > 0 && rules.some(rule => rule.enabled !== false && rule.sound) &&
      <Text role="status" className="dart-effect-enable" size="xs">Für Ton einmal den Bildschirm berühren. Lautstärke am Gerät steuern.</Text>}
  </>, document.body);
}
