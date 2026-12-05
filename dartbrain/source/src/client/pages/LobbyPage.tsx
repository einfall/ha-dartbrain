import { useState } from 'react';
import { Alert, Badge, Button, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import type { Lobby } from '../../shared/types';
import type { ModeDescriptor } from '../../shared/settings';
import { AppCard } from '../components/AppCard';
import { PlayerList } from '../components/PlayerList';
import { LocalProfileSelection } from '../components/profiles/LocalProfileSelection';
import { CreatePlayerProfileDialog } from '../components/profiles/PlayerProfiles';
import { PageHeader } from '../components/PageHeader';
import { CameraIcon } from '../components/AppIcons';
import type { IpadCameraAction } from '../components/IpadCameraPanel';
import { LocalMatchSettingsFields, MatchFormatFields, ModeSettingsFields } from '../components/MatchSettingsPanel';
import { InvitePanel } from '../components/InvitePanel';
import { ResponsiveBoxGrid, type ResponsiveBoxItem } from '../layout/ResponsiveBoxGrid';
import { GridBox } from '../layout/GridBox';
import { LOBBY_LAYOUTS } from '../layout/frontendLayout';
import './local-match-setup.css';

/**
 * The three kinds of lobby there are, as one value.
 *
 * `apiManaged` and `acceptsJoins` are not independent: an API lobby has no shared code, so it is
 * never the "online" one. Read as two booleans they invited a branch that answers `local` for a
 * managed lobby by simply not asking — which is what a caller passing `mode` from `acceptsJoins`
 * alone was doing. Derived here, from the lobby that already says so, and exhaustive: a fourth kind
 * is a compile error in every table below rather than a screen that silently picks a wrong label.
 */
type LobbyKind = 'local' | 'online' | 'managed';

function kindOf(lobby: Lobby): LobbyKind {
  if (lobby.apiManaged) return 'managed';
  return lobby.acceptsJoins ? 'online' : 'local';
}

/** What the home screen calls each kind. See docs/glossary.md — this is the interface's vocabulary. */
const TITLE: Record<LobbyKind, string> = {
  local: 'Spielen',
  online: 'Online Match',
  managed: 'Invited Match',
};

const SUBTITLE: Record<LobbyKind, string> = {
  local: 'Add players and configure the match',
  online: 'Share the code and wait for players to connect',
  managed: 'The organizer has fixed the players and match settings',
};

function formatGoal({ legsToWinSet: legs, setsToWinMatch: sets }: Lobby['settings'], playerCount: number): string {
  const legGoal = legs === 1 ? 'ein Leg' : legs + ' Legs';
  const goal = sets === 1 ? 'Wer zuerst ' + legGoal + ' gewinnt, gewinnt die Partie.'
    : 'Wer zuerst ' + legGoal + ' gewinnt, gewinnt den Satz. Wer zuerst ' + sets + ' Sätze gewinnt, gewinnt die Partie.';
  if (playerCount > 2 && (legs === 2 || legs === 3)) {
    return goal + ' Mit ' + playerCount + ' Spielern sind mehr als ' + (2 * legs - 1) + ' Legs pro Satz möglich.';
  }
  return goal;
}

interface LobbyPageProps {
  ipadCamera?: IpadCameraAction;
  lobby: Lobby;
  modes: ModeDescriptor[];
  isCreator: boolean;
  ownPlayerIds: string[];
  isSpectator: boolean;
  onStartGame: () => void;
  onOpenCameraCheck?: () => void;
  onJoinPlayer?: (code: string) => void;
  error?: string | null;
  onLeave: () => void;
  onUpdateSettings: (settings: any) => void;
  onAddLocalPlayer: (name: string, profileId?: string) => void;
  onRemovePlayer: (playerId: string) => void;
  onReorderPlayer?: (playerId: string, direction: 'up' | 'down') => void;
}

export function LobbyPage({
  lobby,
  modes,
  isCreator,
  ownPlayerIds,
  isSpectator,
  onStartGame,
  onOpenCameraCheck,
  onJoinPlayer,
  error,
  onLeave,
  onUpdateSettings,
  onAddLocalPlayer,
  onRemovePlayer,
  onReorderPlayer,
}: LobbyPageProps) {
  const [inviteCode, setInviteCode] = useState('');
  const kind = kindOf(lobby);
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [profileRevision, setProfileRevision] = useState(0);
  // The server sends `joinedPlayerIds` only for an API lobby, which is also the only kind that is
  // locked — so one value answers both questions the roster box asks.
  const managed = kind === 'managed' ? { joinedPlayerIds: lobby.joinedPlayerIds ?? [] } : undefined;
  const canEdit = !managed && !isSpectator && isCreator;
  const descriptor = modes.find((candidate) => candidate.id === lobby.settings.mode);

  if (kind === 'local' && !isSpectator) return (
    <Stack className="app-page local-match-setup" gap="md">
      <PageHeader title="Spielen" onBack={onLeave}>
        {canEdit && onOpenCameraCheck && <Button variant="default" size="sm" leftSection={<CameraIcon />}
          onClick={onOpenCameraCheck}>Kamera-Check</Button>}
      </PageHeader>
      {error && <Alert color="red" role="alert">{error}</Alert>}
      <AppCard title="Spieler auswählen" className="local-match-setup__players"
        badge={<Badge variant="light" color="gray">{lobby.players.length}/{lobby.maxPlayers}</Badge>}>
        <LocalProfileSelection players={lobby.players} maxPlayers={lobby.maxPlayers} revision={String(profileRevision)}
          error={error} onAdd={onAddLocalPlayer} onRemove={onRemovePlayer} onReorder={canEdit ? onReorderPlayer : undefined}
          onCreate={() => setCreatingProfile(true)} />
      </AppCard>
      <AppCard title="Spieleinstellungen" className="local-match-setup__settings">
        <div className="local-match-settings" data-testid="local-match-settings">
          <LocalMatchSettingsFields settings={lobby.settings} modes={modes} canEdit={canEdit} onChange={onUpdateSettings} />
          <Text className="local-match-settings__summary" size="sm" c="dimmed">{formatGoal(lobby.settings, lobby.players.length)}</Text>
        </div>
      </AppCard>
      {isCreator && <div className="local-match-start" role="region" aria-label="Spielstart">
        <div className="local-match-start__inner">
          <Button size="md" onClick={onStartGame} disabled={lobby.players.length < 1}>Spiel erstellen</Button>
        </div>
      </div>}
      {creatingProfile && <CreatePlayerProfileDialog onClose={() => {
        setCreatingProfile(false);
        setProfileRevision(value => value + 1);
      }} />}
    </Stack>
  );

  const items: ResponsiveBoxItem[] = [
    {
      id: 'overview',
      autoHeight: true,
      content: (
        <GridBox editable={false}>
          <Group justify="space-between" align="center" gap="lg">
            <Stack gap={2}>
              <Title order={2} c="var(--dartbrain-accent)">
                {TITLE[kind]}
                {isSpectator && <Text span c="var(--dartbrain-tone-warning-fg)" fz="lg"> (spectating)</Text>}
              </Title>
              <Text c="dimmed" fz="sm">{SUBTITLE[kind]}</Text>
            </Stack>
            <Group gap="sm">
              {!managed && !isSpectator && isCreator && (
                <Button onClick={onStartGame} disabled={lobby.players.length < 1}>Start Match</Button>
              )}
              <Button variant="default" onClick={onLeave}>Leave</Button>
            </Group>
          </Group>
          <Alert variant="default" mt="md">
            {managed ? 'The match starts automatically when all players have joined' : ownPlayerIds.length === 0
              ? 'Add at least one player to start'
              : 'Add more players or start the match'}
          </Alert>
          {error && <Alert color="red" mt="sm">{error}</Alert>}
        </GridBox>
      ),
    },
    {
      id: 'match-settings',
      autoHeight: true,
      content: (
        <GridBox title="Match format" editable={false}>
          <MatchFormatFields settings={lobby.settings} modes={modes} canEdit={canEdit} onChange={onUpdateSettings} />
        </GridBox>
      ),
    },
    {
      id: 'players',
      autoHeight: true,
      content: (
        <GridBox
          title="Players"
          badge={(
            <Badge variant="light" color={lobby.players.length >= lobby.maxPlayers ? 'red' : 'gray'}>
              {managed ? `${managed.joinedPlayerIds.length}/${lobby.players.length} joined` : lobby.players.length >= lobby.maxPlayers
                ? `Full — ${lobby.maxPlayers} max`
                : `${lobby.players.length}/${lobby.maxPlayers}`}
            </Badge>
          )}
          editable={false}
        >
          <PlayerList
            players={lobby.players}
            managed={managed}
            maxPlayers={lobby.maxPlayers}
            isCreator={isCreator}
            isSpectator={isSpectator}
            ownPlayerIds={ownPlayerIds}
            onAdd={onAddLocalPlayer}
            onRemove={onRemovePlayer}
            onReorder={onReorderPlayer}
          />
          {managed && !isSpectator && onJoinPlayer && (
            <Group mt="md" align="flex-end">
              <TextInput label="Player invite code" value={inviteCode} maxLength={6}
                onChange={(event) => setInviteCode(event.currentTarget.value.toUpperCase())} />
              <Button disabled={inviteCode.trim().length !== 6}
                onClick={() => { onJoinPlayer(inviteCode.trim()); setInviteCode(''); }}>
                Add player by invite code
              </Button>
            </Group>
          )}
        </GridBox>
      ),
    },
  ];

  if (descriptor) {
    items.push({
      id: 'mode-settings',
      autoHeight: true,
      content: (
        <GridBox title={`${descriptor.label} settings`} editable={false}>
          <ModeSettingsFields settings={lobby.settings} modes={modes} canEdit={canEdit} onChange={onUpdateSettings} />
        </GridBox>
      ),
    });
  }

  if (kind === 'online' && isCreator) {
    items.push({
      id: 'invite',
      autoHeight: true,
      content: (
        <GridBox title="Invite" editable={false} centered>
          <InvitePanel
            inviteCode={lobby.inviteCode}
            userCount={lobby.userCount}
            maxPlayers={lobby.maxPlayers}
            isClosed={!lobby.admitting}
          />
        </GridBox>
      ),
    });
  }

  return <ResponsiveBoxGrid defaultLayouts={LOBBY_LAYOUTS} items={items} />;
}
