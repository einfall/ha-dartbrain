import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Alert, Button, Group, Modal, Stack, Text } from '@mantine/core';
import type { LocalProfile } from '../../../shared/profiles';
import type { Player } from '../../../shared/types';
import { ProfileAvatar } from './AvatarPicker';
import { useProfileResource } from './profileApi';
import './local-profile-selection.css';

interface LocalProfileSelectionProps {
  players: Player[];
  maxPlayers: number;
  revision: string;
  error?: string | null;
  onAdd: (name: string, profileId: string) => void;
  onRemove: (playerId: string) => void;
  onReorder?: (playerId: string, direction: 'up' | 'down') => void;
  onCreate: () => void;
}

const LONG_PRESS_MS = 450;

export function LocalProfileSelection({ players, maxPlayers, revision, error, onAdd, onRemove, onReorder, onCreate }: LocalProfileSelectionProps) {
  const { result, retry } = useProfileResource<LocalProfile[]>(undefined, revision);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [ordering, setOrdering] = useState<string | null>(null);
  const press = useRef<{ pointerId: number; x: number; y: number; timer: number } | null>(null);
  const suppressClick = useRef(false);
  const cancelPress = useCallback(() => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  }, []);
  useEffect(() => cancelPress, [cancelPress]);

  function beginPress(event: PointerEvent<HTMLButtonElement>, playerId: string) {
    if (!event.isPrimary || event.button !== 0) return;
    cancelPress();
    suppressClick.current = false;
    const timer = window.setTimeout(() => {
      suppressClick.current = true;
      setOrdering(playerId);
      press.current = null;
    }, LONG_PRESS_MS);
    press.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, timer };
  }

  function cancelIfMoving(event: PointerEvent<HTMLButtonElement>) {
    const active = press.current;
    if (active?.pointerId === event.pointerId && Math.hypot(event.clientX - active.x, event.clientY - active.y) > 10) cancelPress();
  }

  // Keep a tap from queuing the same action twice before its roster update arrives.
  // Other profiles remain selectable, up to the seats left after pending additions.
  useEffect(() => {
    const selected = new Set(players.map(player => player.profileId ?? player.id));
    setPending(previous => {
      const entries = Object.entries(previous);
      const waiting = entries.filter(([id, wanted]) => selected.has(id) !== wanted);
      return waiting.length === entries.length ? previous : Object.fromEntries(waiting);
    });
  }, [players]);
  useEffect(() => {
    if (error) setPending({});
  }, [error]);
  useEffect(() => {
    if (!Object.keys(pending).length) return;
    // A connection lost between a tap and its response must allow another attempt.
    const timer = window.setTimeout(() => setPending({}), 5000);
    return () => window.clearTimeout(timer);
  }, [pending]);

  const selected = new Set(players.map(player => player.profileId ?? player.id));
  const usedNames = new Set(players.map(player => player.name.trim().toLowerCase()));
  const reserved = Object.entries(pending).filter(([id, adding]) => adding && !selected.has(id)).length;
  const full = players.length + reserved >= maxPlayers;
  const canReorder = Boolean(onReorder && players.length > 1);
  const orderIndex = players.findIndex(player => player.id === ordering);
  const orderingPlayer = players[orderIndex];

  function tile(id: string, name: string, avatarId: string | null, player?: Player, index?: number) {
    const nameTaken = !player && usedNames.has(name.trim().toLowerCase());
    const reposition = player && canReorder ? player.id : null;
    const orderLabel = 'Startposition von ' + name + ' ändern';
    return (
      <div className="local-profile-selection__item" key={id}>
        <button type="button" className="local-profile-selection__tile"
          aria-label={name} aria-pressed={!!player} disabled={id in pending || (!player && (full || nameTaken))}
          title={nameTaken ? 'Dieser Name ist bereits ausgewählt.' : !player && full ? 'Alle Spielerplätze sind belegt.' : undefined}
          onPointerDown={event => {
            if (reposition) beginPress(event, reposition);
            else suppressClick.current = false;
          }}
          onPointerMove={cancelIfMoving} onPointerUp={cancelPress} onPointerCancel={cancelPress} onPointerLeave={cancelPress}
          onContextMenu={reposition ? event => {
            event.preventDefault();
            cancelPress();
            suppressClick.current = true;
            setOrdering(reposition);
          } : undefined}
          onClick={event => {
            if (event.detail > 0 && suppressClick.current) {
              suppressClick.current = false;
              return;
            }
            setPending(previous => ({ ...previous, [id]: !player }));
            if (player) onRemove(player.id);
            else onAdd(name, id);
          }}>
          <ProfileAvatar name={name} avatarId={avatarId} size="var(--local-profile-avatar-size, 48px)" />
          <span className="local-profile-selection__name">{name}</span>
        </button>
        {index !== undefined && (reposition ? (
          <button type="button" className="local-profile-selection__position" title={orderLabel}
            aria-label={orderLabel} aria-haspopup="dialog" onClick={() => setOrdering(reposition)}>{index + 1}</button>
        ) : <span className="local-profile-selection__position" aria-label={'Startposition ' + (index + 1)}>{index + 1}</span>)}
      </div>
    );
  }

  return (
    <Stack gap="sm">
      {result.loading && <Text role="status" size="sm">Profile werden geladen …</Text>}
      {'error' in result && <Alert color="red" role="alert">{result.error}{' '}
        <Button variant="subtle" size="xs" onClick={retry}>Erneut versuchen</Button>
      </Alert>}
      <div className="local-profile-selection" role="group" aria-label="Spieler auswählen">
        {players.map((player, index) => tile(player.profileId ?? player.id, player.name, player.avatarId ?? null, player, index))}
        {'data' in result && result.data.filter(profile => !selected.has(profile.id))
          .map(profile => tile(profile.id, profile.name, profile.avatarId))}
        <button type="button" className="local-profile-selection__tile local-profile-selection__create" onClick={onCreate}>
          <span className="local-profile-selection__plus" aria-hidden="true">+</span>
          <span className="local-profile-selection__name">Profil anlegen</span>
        </button>
      </div>
      {orderingPlayer && <Modal opened centered size="xs" onClose={() => setOrdering(null)} closeOnClickOutside={false}
        title={'Startposition von ' + orderingPlayer.name}>
        <Stack>
          <Text role="status" ta="center">{orderIndex + 1} von {players.length}</Text>
          <Group grow>
            <Button variant="default" disabled={orderIndex === 0} onClick={() => onReorder?.(orderingPlayer.id, 'up')}>Nach vorne</Button>
            <Button variant="default" disabled={orderIndex === players.length - 1} onClick={() => onReorder?.(orderingPlayer.id, 'down')}>Nach hinten</Button>
          </Group>
          <Button onClick={() => setOrdering(null)}>Fertig</Button>
        </Stack>
      </Modal>}
    </Stack>
  );
}
