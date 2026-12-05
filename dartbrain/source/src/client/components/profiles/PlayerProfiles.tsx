import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ActionIcon, Alert, Button, Group, Modal, Paper, Stack, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { mostRecentProfileGame, type LocalProfile, type ProfileHistory } from '../../../shared/profiles';
import { PageHeader } from '../PageHeader';
import { LastPlayed } from './LastPlayed';
import { AvatarPicker, ProfileAvatar } from './AvatarPicker';
import { ProfileStatistics } from './ProfileStatistics';
import { ProfileStatisticsSelector } from './ProfileStatisticsSelector';
import { ProfileNumbers } from './ProfileOverview';
import { profileRequest, useProfileResource } from './profileApi';
import './profileViews.css';

type ProfileAction = { kind: 'statistics'; profile: LocalProfile } | { kind: 'edit'; profile?: LocalProfile; deleting?: boolean };

export function CreatePlayerProfileDialog({ onClose }: { onClose: () => void }) {
  return <Modal opened onClose={onClose} centered size="lg" title="Profil anlegen">
    <ProfileForm onSave={onClose} onCancel={onClose} onDeleted={onClose} />
  </Modal>;
}

export function PlayerProfiles() {
  const navigate = useNavigate();
  return <Stack className="app-page profile-page profile-page--library" gap="md">
    <ProfileLibrary onBack={() => navigate('/')} />
  </Stack>;
}

export function PlayerStatisticsPage() {
  const navigate = useNavigate();
  const { result, retry } = useProfileResource<LocalProfile[]>();
  const [selectedId, setSelectedId] = useState<string>();
  const players = 'data' in result ? result.data : [];
  const selected = players.find(player => player.id === selectedId) ?? players[0];
  const heading = <PageHeader title="Statistiken" onBack={() => navigate('/')} backLabel="Zurück zur Startseite" />;
  return <Stack className="app-page profile-page" gap="md">
    {selected ? <ProfileStatisticsSelector profiles={players} selected={selected} onSelect={setSelectedId} heading={heading}>
      <ProfileStatistics key={selected.id} profile={selected} showIdentity={false} />
    </ProfileStatisticsSelector> : <>
      {heading}
      {result.loading ? <Text role="status">Profile werden geladen …</Text> : 'error' in result
        ? <Alert color="red" role="alert">{result.error} <Button size="xs" variant="subtle" onClick={retry}>Erneut versuchen</Button></Alert>
        : <Text c="dimmed">Noch keine Spielerprofile angelegt.</Text>}
    </>}
  </Stack>;
}

function ProfileLibrary({ onBack }: { onBack: () => void }) {
  const { result, retry } = useProfileResource<LocalProfile[]>();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [action, setAction] = useState<ProfileAction | null>(null);
  const profiles = 'data' in result ? result.data : [];
  const matches = profiles.filter(profile => profile.name.toLocaleLowerCase('de-DE').includes(query.trim().toLocaleLowerCase('de-DE')));
  const selected = matches.find(profile => profile.id === selectedId) ?? matches[0];

  if (action?.kind === 'statistics') return <ProfileStatistics profile={action.profile}
    pageHeading={<PageHeader title="Statistiken" onBack={() => setAction(null)} backLabel="Zurück zu Spielerprofilen" />} />;

  return <>
    <PageHeader title="Spielerprofile" onBack={onBack} backLabel="Zurück zur Startseite" />
    <div className="profile-library">
      <Stack className="profile-library__roster" gap="sm">
        <Group className="profile-library__toolbar" wrap="nowrap" gap="xs">
          <TextInput className="profile-library__search" type="search" aria-label="Spieler suchen" placeholder="Spieler suchen"
            value={query} onChange={event => setQuery(event.currentTarget.value)} />
          <Button aria-label="Profil anlegen" disabled={result.loading || 'error' in result}
            onClick={() => setAction({ kind: 'edit' })}>+ Neu</Button>
        </Group>
        <Stack className="profile-library__list" gap="xs" role="group" aria-label="Spielerliste">
          {result.loading ? <Text role="status">Profile werden geladen …</Text> : 'error' in result ? (
            <Alert color="red" role="alert">{result.error} <Button size="xs" variant="subtle" onClick={retry}>Erneut versuchen</Button></Alert>
          ) : !matches.length ? <Text c="dimmed" size="sm">{profiles.length ? 'Keine passenden Spielerprofile.' : 'Noch keine Spielerprofile angelegt.'}</Text>
            : matches.map(profile => <UnstyledButton key={profile.id} className="profile-library__player"
              aria-label={profile.name + ' öffnen'} aria-pressed={selected?.id === profile.id}
              onClick={() => { setSelectedId(profile.id); setAction(null); }}>
              <ProfileAvatar name={profile.name} avatarId={profile.avatarId} size="var(--profile-list-avatar)" />
              <div className="profile-library__player-name">
                <Text fw={650} truncate>{profile.name}</Text>
                <LastPlayed lastPlayedAt={profile.lastPlayedAt} />
              </div>
              <span aria-hidden="true">›</span>
            </UnstyledButton>)}
        </Stack>
      </Stack>
      {action?.kind === 'edit' ? <Paper withBorder p="md" radius="lg" className="profile-library__detail">
        <Title order={3} size="h4" mb="md">{action.profile ? 'Profil bearbeiten' : 'Profil anlegen'}</Title>
        <ProfileForm key={(action.profile?.id ?? 'new') + Boolean(action.deleting)} profile={action.profile} deleting={action.deleting}
          onCancel={() => setAction(null)} onDeleted={() => { setAction(null); setSelectedId(null); retry(); }}
          onSave={profile => { setAction(null); setSelectedId(profile.id); setQuery(''); retry(); }} />
      </Paper> : selected && <ProfilePreview key={selected.id} profile={selected}
        onView={() => setAction({ kind: 'statistics', profile: selected })}
        onEdit={() => setAction({ kind: 'edit', profile: selected })}
        onDelete={() => setAction({ kind: 'edit', profile: selected, deleting: true })} />}
    </div>
  </>;
}

function ProfilePreview({ profile, onView, onEdit, onDelete }: {
  profile: LocalProfile; onView: () => void; onEdit: () => void; onDelete: () => void;
}) {
  const { result, retry } = useProfileResource<ProfileHistory>(profile.id);
  return <Paper withBorder p="md" radius="lg" className="profile-library__detail">
    <Stack gap="sm">
      <Group wrap="nowrap" justify="space-between">
        <Group wrap="nowrap" gap="sm" miw={0}>
          <ProfileAvatar name={profile.name} avatarId={profile.avatarId} size="var(--profile-detail-avatar, 46px)" />
          <div>
            <Title order={3} size="h4" style={{ overflowWrap: 'anywhere' }}>{profile.name}</Title>
            <LastPlayed lastPlayedAt={'data' in result ? mostRecentProfileGame(result.data.matches) : profile.lastPlayedAt} />
          </div>
        </Group>
        <Group wrap="nowrap" gap={4}>
          <ActionIcon size={34} variant="subtle" aria-label="Profil bearbeiten" title="Profil bearbeiten" onClick={onEdit}>
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="m4 20 4-1L20 7a2 2 0 0 0-3-3L5 16zm11-14 3 3" />
            </svg>
          </ActionIcon>
          <ActionIcon size={34} variant="subtle" color="red" aria-label="Profil löschen" title="Profil löschen" onClick={onDelete}>
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="M4 6h16M9 6V3h6v3m3 0-1 14H7L6 6m4 4v6m4-6v6" />
            </svg>
          </ActionIcon>
        </Group>
      </Group>
      <Button variant="default" aria-label={'Statistik von ' + profile.name} onClick={onView}>Statistiken für {profile.name}</Button>
      {result.loading ? <Text size="sm" role="status">Statistik wird geladen …</Text> : 'error' in result ? (
        <Alert color="red" role="alert">{result.error} <Button variant="subtle" size="xs" onClick={retry}>Erneut versuchen</Button></Alert>
      ) : <ProfileNumbers profile={profile} matches={result.data.matches} compact />}
    </Stack>
  </Paper>;
}

function ProfileForm({ profile, deleting = false, onSave, onCancel, onDeleted }: {
  deleting?: boolean;
  profile?: LocalProfile; onSave: (profile: LocalProfile) => void; onCancel: () => void; onDeleted: () => void;
}) {
  const [name, setName] = useState(profile?.name ?? '');
  const [avatarId, setAvatarId] = useState<string | null>(profile?.avatarId ?? null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(deleting);
  async function deleteProfile() {
    if (!profile || busy) return;
    setBusy(true);
    setError('');
    try {
      await profileRequest(profile.id, { method: 'DELETE' });
      onDeleted();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Löschen fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (busy || !name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const saved = await profileRequest<LocalProfile>(profile?.id, {
        method: profile ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), avatarId }),
      });
      onSave(saved);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Speichern fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }
  if (confirmDelete && profile) {
    return (
      <Alert title={'Profil „' + profile.name + '“ löschen?'} color="red">
        <Text size="sm">Die gespeicherten Ergebnisse dieses Profils werden dauerhaft gelöscht. Andere Spieler behalten ihre Ergebnisse.</Text>
        {error && <Text c="red" role="alert">{error}</Text>}
        <Group justify="flex-end" mt="sm">
          <Button variant="default" onClick={deleting ? onCancel : () => setConfirmDelete(false)} disabled={busy}>Abbrechen</Button>
          <Button color="red" loading={busy} onClick={() => void deleteProfile()}>Endgültig löschen</Button>
        </Group>
      </Alert>
    );
  }
  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Stack>
        <TextInput label="Profilname" value={name} required maxLength={20} autoComplete="off"
          onChange={(event) => setName(event.currentTarget.value)} data-autofocus />
        <AvatarPicker name={name} value={avatarId} onChange={setAvatarId} />
        <Group justify="flex-end">
          {profile && <Button type="button" variant="subtle" color="red" mr="auto"
            disabled={busy} onClick={() => { setError(''); setConfirmDelete(true); }}>Profil löschen</Button>}
          <Button type="button" variant="default" onClick={onCancel} disabled={busy}>Abbrechen</Button>
          <Button type="submit" loading={busy} disabled={!name.trim()}>Speichern</Button>
        </Group>
        {error && <Alert color="red" role="alert">{error}</Alert>}
      </Stack>
    </form>
  );
}
