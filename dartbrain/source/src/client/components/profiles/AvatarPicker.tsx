import { Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { useId, useRef, useState } from 'react';
import { avatars, avatarUrl } from '../../../shared/avatarCatalog';
import './avatars.css';

interface ProfileAvatarProps {
  avatarId?: string | null;
  name: string;
  size?: number | string;
}

export function ProfileAvatar({ avatarId, name, size = 40 }: ProfileAvatarProps) {
  const src = avatarUrl(avatarId);
  const [failedUrl, setFailedUrl] = useState<string>();
  const words = name.trim().split(/\s+/u);
  const first = [...words[0]][0] ?? '';
  const last = words.length > 1 ? [...words[words.length - 1]][0] : '';
  const initials = (first + last).toLocaleUpperCase() || '?';
  const fontSize = typeof size === 'number' ? Math.max(12, Math.round(size / 2.5)) : `max(12px, calc(${size} / 2.5))`;

  return (
    <span className="profile-avatar" aria-hidden="true"
      style={{ width: size, height: size, fontSize }}>
      {src && src !== failedUrl ? (
        <img src={src} alt="" crossOrigin="anonymous" loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onError={() => setFailedUrl(src)} />
      ) : initials}
    </span>
  );
}

function normalizeSearch(value: string) {
  return value.trim().toLocaleLowerCase('de-DE').normalize('NFD').replace(/\p{M}/gu, '');
}

export function AvatarPicker({ value, onChange, name = '' }: {
  value: string | null;
  onChange: (id: string | null) => void;
  name?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const galleryRef = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const queryText = normalizeSearch(query);
  const visible = queryText ? avatars.filter(avatar => avatar.id === queryText || normalizeSearch(avatar.label).includes(queryText)) : avatars;

  const choose = (id: string | null) => {
    onChange(id);
    setOpen(false);
  };

  return (
    <Stack gap="xs" role="group" aria-labelledby={labelId}>
      <Text id={labelId} size="sm" fw={500}>Profilbild</Text>
      <Group gap="sm">
        <span data-testid="avatar-picker-preview" data-avatar-id={value ?? ''}
          role="img" aria-label={value ? `Ausgewählter Avatar ${value}` : 'Initialen des Profils'}>
          <ProfileAvatar avatarId={value} name={name} size={56} />
        </span>
        <Button type="button" variant="default" data-testid="avatar-picker-toggle" aria-haspopup="dialog"
          onClick={() => { setQuery(''); setOpen(true); }}>
          {value ? 'Bild ändern' : 'Bild auswählen'}
        </Button>
        {value && <Button type="button" variant="subtle" onClick={() => choose(null)}>Initialen verwenden</Button>}
      </Group>
      <Modal opened={open} onClose={() => setOpen(false)} stackId="avatar-picker" size="42rem" xOffset={0} yOffset={0}
        title="Wähle deinen Avatar" closeButtonProps={{ 'aria-label': 'Avatar-Auswahl schließen' }}
        classNames={{ inner: 'avatar-picker-sheet__inner', content: 'avatar-picker-sheet', header: 'avatar-picker-sheet__header', body: 'avatar-picker-sheet__body' }}
        onEnterTransitionEnd={() => galleryRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })}>
        <TextInput type="search" size="md" aria-label="Avatar suchen" placeholder="Avatar suchen" autoComplete="off"
          value={query} onChange={event => { setQuery(event.currentTarget.value); galleryRef.current?.scrollTo(0, 0); }}
          leftSection={<svg viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" strokeWidth="1.7" fill="none" aria-hidden="true">
            <circle cx="10" cy="10" r="5.5" /><path d="m14 14 5 5" />
          </svg>} />
        <Text size="sm" c="dimmed" role="status">{queryText ? `${visible.length} von ${avatars.length} Avataren` : `${avatars.length} Avatare`}</Text>
        <div ref={galleryRef} className="avatar-picker-sheet__gallery" role="group" aria-label="Avatare">
          {visible.length ? <div className="profile-avatar-grid">
            {visible.map(avatar => (
              <button type="button" key={avatar.id} className="profile-avatar-option"
                aria-pressed={value === avatar.id} onClick={() => choose(avatar.id)}>
                <span className="profile-avatar-option__thumb" aria-hidden="true">
                  <AvatarThumbnail id={avatar.id} url={avatar.url} />
                </span>
                <span className="profile-avatar-option__label">{avatar.label}</span>
              </button>
            ))}
          </div> : <Text size="sm" c="dimmed">Keine passenden Avatare gefunden.</Text>}
        </div>
      </Modal>
    </Stack>
  );
}

function AvatarThumbnail({ id, url }: { id: string; url: string }) {
  const [failed, setFailed] = useState(false);
  return failed
    ? <span className="profile-avatar-unavailable">#{id}<small>Bild fehlt</small></span>
    : <img src={url} alt="" crossOrigin="anonymous" loading="lazy" decoding="async" referrerPolicy="no-referrer"
        onError={() => setFailed(true)} />;
}
